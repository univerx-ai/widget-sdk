// Customer-side cobrowsing WebSocket relay client.
//
// Mirror of agent src/lib/realtime/relayClient.ts; keep in sync — minus
// agent-only concerns:
//   - no sendText (used by agent for control-request hooks)
//   - no proactive token refresh (the widget has no authenticated relay-token
//     endpoint; it relies on server-pushed `token:refresh:` only)
//
// All wire-level invariants (frame layout, HMAC keying, reconnect backoff,
// sequence reset on reconnect, HMAC-failure threshold) match the agent so
// the relay sees customer ↔ agent traffic as symmetrical.

import { FrameType, parseFrame, type RelayFrame } from './frameParser';
import { buildSignedFrame } from './frameBuilder';
import { createHmacSession, HmacFailureTracker, type HmacSession } from './hmac';
import { SequenceTracker } from './sequence';

/**
 * Canonical wire-protocol version this client implements. The relay
 * enforces v1 via the `Sec-WebSocket-Protocol: cobrowsing.v1` subprotocol
 * header (CB-06 §4).
 */
export const protocolVersion = 1;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type RelayConnectionStatus =
	| 'connecting'
	| 'connected'
	| 'reconnecting'
	| 'disconnected'
	| 'failed';

export interface RelayClientOptions {
	sessionId: string;
	relayUrl: string;
	token: string;
	hmacKey: Uint8Array;
	/**
	 * Base64-standard encoding of `hmacKey`, exactly as the issuing JWT's
	 * `hmac_key` claim. Used on `token:refresh:` to assert the rotated JWT
	 * targets the same session-derived key (CB-03 §4 / CB-11 §2).
	 */
	hmacKeyB64: string;
	onFrame: (frame: RelayFrame) => void;
	onStatusChange: (status: RelayConnectionStatus) => void;
}

export interface SendBinaryInput {
	frameType: FrameType;
	payload: Uint8Array;
}

export interface RelayClientHandle {
	/**
	 * Sign and send a canonical v1 binary frame. The sequence number is
	 * assigned from the client's monotonic `SequenceTracker` (resets on
	 * reconnect — CB-03 §6). The widget emits SNAPSHOT, MUTATION, SCROLL,
	 * RESIZE, CURSOR; the agent emits INPUT + ACK (CB-11 §2).
	 */
	sendBinary(input: SendBinaryInput): Promise<void>;
	/** Clean disconnect. */
	disconnect(): void;
	/** Current connection status. */
	getStatus(): RelayConnectionStatus;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const MAX_RECONNECT_ATTEMPTS = 10;
const HMAC_FAILURE_THRESHOLD = 3;

// ---------------------------------------------------------------------------
// Backoff: min(1s × 2^attempt, 30s) × (0.8 + random × 0.4)
// ---------------------------------------------------------------------------

function computeBackoff(attempt: number): number {
	const base = Math.min(1000 * Math.pow(2, attempt), 30000);
	return base * (0.8 + Math.random() * 0.4);
}

// ---------------------------------------------------------------------------
// JWT helpers (unverified — the relay verifies signatures server-side)
// ---------------------------------------------------------------------------

interface RelayJwtClaims {
	hmac_key?: string;
	exp?: number;
}

function decodeRelayJwtClaims(jwt: string): RelayJwtClaims | null {
	const parts = jwt.split('.');
	if (parts.length !== 3) return null;
	try {
		const segment = parts[1].replace(/-/g, '+').replace(/_/g, '/');
		const padded = segment + '==='.slice((segment.length + 3) % 4);
		const json = atob(padded);
		const parsed = JSON.parse(json) as RelayJwtClaims;
		if (typeof parsed !== 'object' || parsed === null) return null;
		return parsed;
	} catch {
		return null;
	}
}

/**
 * Validate a WebSocket URL before handing it to the constructor.
 *   - `wss:` always accepted
 *   - `ws:` accepted only when the page is NOT served over https
 *   - everything else rejected
 */
function isValidWebSocketUrl(url: string): boolean {
	let parsed: URL;
	try {
		parsed = new URL(url);
	} catch {
		return false;
	}
	if (parsed.protocol === 'wss:') return true;
	const isSecureContext = typeof location !== 'undefined' && location.protocol === 'https:';
	return !isSecureContext && parsed.protocol === 'ws:';
}

/**
 * Typed exception raised when a relay JWT is unusable. The widget host
 * should surface this to the user (CB-11 §1 protocolMismatch toast).
 */
export class RelayProtocolError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'RelayProtocolError';
	}
}

// ---------------------------------------------------------------------------
// Relay Client
// ---------------------------------------------------------------------------

export function createRelayClient(options: RelayClientOptions): RelayClientHandle {
	// Pre-flight: bail before any side effect when the issued JWT lacks an
	// hmac_key claim. CB-11 §1: surface as `protocolMismatch` to the host.
	const claims = decodeRelayJwtClaims(options.token);
	if (!claims || !claims.hmac_key) {
		throw new RelayProtocolError('relay JWT is missing hmac_key claim');
	}
	if (claims.hmac_key !== options.hmacKeyB64) {
		throw new RelayProtocolError('relay JWT hmac_key does not match the established session key');
	}

	let status: RelayConnectionStatus = 'disconnected';
	let ws: WebSocket | null = null;
	let reconnectAttempts = 0;
	let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
	let destroyed = false;

	// Token held in closure — never in stores or localStorage.
	let currentToken = options.token;

	// HMAC session, lazily imported on first connect.
	let hmacSession: HmacSession | null = null;

	// Outbound monotonic u32 sequence (CB-03 §6) — resets on reconnect.
	const outboundSeq = new SequenceTracker();

	// HMAC failure tracking
	const hmacTracker = new HmacFailureTracker(HMAC_FAILURE_THRESHOLD, () => {
		// 3 consecutive HMAC failures → close and reconnect.
		handleHmacThreshold();
	});

	function setStatus(newStatus: RelayConnectionStatus) {
		if (status === newStatus) return;
		status = newStatus;
		options.onStatusChange(newStatus);
	}

	function cleanup() {
		destroyed = true;
		clearTimers();
		if (ws) {
			ws.onopen = null;
			ws.onmessage = null;
			ws.onclose = null;
			ws.onerror = null;
			if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
				ws.close(1000);
			}
			ws = null;
		}
	}

	function clearTimers() {
		if (reconnectTimer !== null) {
			clearTimeout(reconnectTimer);
			reconnectTimer = null;
		}
	}

	// -----------------------------------------------------------------------
	// Token rotation (server push only on the customer side)
	// -----------------------------------------------------------------------

	function handleServerTokenRefresh(jwt: string) {
		const rotated = decodeRelayJwtClaims(jwt);
		if (!rotated || !rotated.hmac_key) {
			console.error('[cobrowsing] rotated relay JWT missing hmac_key claim');
			return;
		}
		if (rotated.hmac_key !== options.hmacKeyB64) {
			console.error('[cobrowsing] rotated relay JWT hmac_key does not match session key');
			return;
		}
		currentToken = jwt;
	}

	// -----------------------------------------------------------------------
	// HMAC threshold handler
	// -----------------------------------------------------------------------

	function handleHmacThreshold() {
		if (destroyed) return;
		if (ws) {
			ws.close(4001, 'HMAC failures');
			ws = null;
		}
		reconnectAttempts = 0;
		scheduleReconnect();
	}

	// -----------------------------------------------------------------------
	// WebSocket connection
	// -----------------------------------------------------------------------

	async function connect() {
		if (destroyed) return;

		setStatus(reconnectAttempts > 0 ? 'reconnecting' : 'connecting');

		if (!isValidWebSocketUrl(options.relayUrl)) {
			setStatus('failed');
			return;
		}

		if (!hmacSession) {
			hmacSession = await createHmacSession(options.hmacKey);
		}

		const socket = new WebSocket(options.relayUrl);
		socket.binaryType = 'arraybuffer';
		ws = socket;

		socket.onopen = () => {
			if (destroyed || socket !== ws) return;

			socket.send(`auth:${currentToken}`);

			reconnectAttempts = 0;
			hmacTracker.reset();
			outboundSeq.reset();
			setStatus('connected');
		};

		socket.onmessage = async (event: MessageEvent) => {
			if (destroyed || socket !== ws) return;

			if (typeof event.data === 'string') {
				const text = event.data as string;
				if (text.startsWith('token:refresh:')) {
					handleServerTokenRefresh(text.slice('token:refresh:'.length));
				}
				return;
			}

			if (event.data instanceof ArrayBuffer) {
				const raw = parseFrame(event.data);
				if (!raw) return;

				if (!hmacSession) return;
				const valid = await hmacSession.verify(raw.signed, raw.hmac);
				if (!valid) {
					hmacTracker.recordFailure();
					return;
				}
				hmacTracker.recordSuccess();

				options.onFrame({
					frameType: raw.frameType,
					sequence: raw.sequence,
					payload: raw.payload
				});
			}
		};

		socket.onclose = (event: CloseEvent) => {
			if (destroyed || socket !== ws) return;
			ws = null;

			if (event.code === 1000) {
				setStatus('disconnected');
				return;
			}
			scheduleReconnect();
		};

		socket.onerror = () => {
			// Error always precedes close — handled in onclose.
		};
	}

	// -----------------------------------------------------------------------
	// Reconnect with exponential backoff
	// -----------------------------------------------------------------------

	function scheduleReconnect() {
		if (destroyed) return;

		reconnectAttempts++;

		if (reconnectAttempts > MAX_RECONNECT_ATTEMPTS) {
			setStatus('failed');
			return;
		}

		setStatus('reconnecting');
		const delay = computeBackoff(reconnectAttempts - 1);
		reconnectTimer = setTimeout(() => {
			reconnectTimer = null;
			connect();
		}, delay);
	}

	// -----------------------------------------------------------------------
	// Start
	// -----------------------------------------------------------------------

	connect();

	return {
		async sendBinary(input: SendBinaryInput) {
			if (ws?.readyState !== WebSocket.OPEN || !hmacSession) return;
			const sequence = outboundSeq.take();
			const frame = await buildSignedFrame(hmacSession.signingKey, {
				frameType: input.frameType,
				sequence,
				payload: input.payload
			});
			if (ws?.readyState === WebSocket.OPEN) {
				ws.send(frame.buffer as ArrayBuffer);
			}
		},

		disconnect() {
			cleanup();
			setStatus('disconnected');
		},

		getStatus() {
			return status;
		}
	};
}
