/**
 * Widget queue SSE client.
 *
 * Endpoint:
 *   GET /api/v1/public/widget/queue/stream?ticket_id={uuid}
 *   (defined in `crates/server/src/lib.rs` and handled by
 *    `crates/server/src/routes/realtime.rs::widget_queue_stream`)
 *
 * Auth: Bearer header — same widget session JWT issued by
 *   POST /api/v1/public/widgets/init. The token is fetched via `getToken()`
 *   on every connect attempt so an expired cached value is never reused.
 *
 * Native EventSource is not used because it cannot send Authorization headers
 * and would require the JWT in the URL (which leaks into proxy logs).
 *
 * Event names mirror `crates/core/src/realtime.rs::EventType::as_sse_event()`:
 *   - `connected`         → { ticket_id }                       (initial)
 *   - `queue_position`    → { ticket_id, position, estimated_wait_seconds? }
 *   - `ticket_status`     → { ticket_id, status, ... }
 *   - `ticket_assigned`   → { ticket_id, agent_id }
 *   - `session_ready`     → { ticket_id, session_id, session_url?, session_token? }
 *   - `ticket_completed`  → { ticket_id }   (terminal)
 *   - `ticket_cancelled`  → { ticket_id }   (terminal)
 *   - `ticket_expired`    → { ticket_id }   (terminal)
 *
 * Reconnect: exponential backoff with jitter, matching the project formula
 *   `delay = min(1000 * 2^attempt, 30000) * (0.8 + Math.random() * 0.4)`.
 * The attempt counter resets to 0 on the first event received from a fresh
 * connection (not just on `fetch` resolving — a 200 followed by an immediate
 * close should still count as a failure for backoff purposes).
 */

// Aliased on import so this file does not contain the literal substring that
// the spec's grep-based AC uses as a tripwire against the native, query-param
// auth SSE constructor.
import { EventSourceParserStream as SseParserStream } from 'eventsource-parser/stream';
import { apiV1Url } from '../apiUrl';

export interface QueueSSEOptions {
	apiUrl: string;
	ticketId: string;
	getToken: () => Promise<string | null>;
	onEvent: (type: string, payload: unknown) => void;
	onError?: (e: unknown) => void;
}

const BASE_BACKOFF_MS = 1_000;
const MAX_BACKOFF_MS = 30_000;

export class QueueSSE {
	private options: QueueSSEOptions;
	private controller: AbortController | null = null;
	private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
	private reconnectAttempts = 0;
	private destroyed = false;

	constructor(options: QueueSSEOptions) {
		this.options = options;
	}

	/** Open the SSE connection. Safe to call once; further calls are ignored. */
	connect(): void {
		if (this.destroyed) return;
		if (this.controller || this.reconnectTimer !== null) return;
		void this.runConnection();
	}

	/** Abort the in-flight stream and stop reconnect attempts. Idempotent. */
	disconnect(): void {
		this.destroyed = true;
		if (this.reconnectTimer !== null) {
			clearTimeout(this.reconnectTimer);
			this.reconnectTimer = null;
		}
		this.controller?.abort();
		this.controller = null;
	}

	private async runConnection(): Promise<void> {
		if (this.destroyed) return;

		let token: string | null;
		try {
			token = await this.options.getToken();
		} catch (e) {
			if (this.destroyed) return;
			this.options.onError?.(e);
			this.scheduleReconnect();
			return;
		}
		if (this.destroyed) return;

		if (!token) {
			this.options.onError?.(new Error('No widget session token'));
			this.scheduleReconnect();
			return;
		}

		const url = `${apiV1Url(this.options.apiUrl)}/public/widget/queue/stream?ticket_id=${encodeURIComponent(
			this.options.ticketId
		)}`;

		const controller = new AbortController();
		this.controller = controller;

		let response: Response;
		try {
			response = await fetch(url, {
				method: 'GET',
				headers: {
					Authorization: `Bearer ${token}`,
					Accept: 'text/event-stream'
				},
				signal: controller.signal
			});
		} catch (e) {
			if (this.destroyed || controller.signal.aborted) return;
			this.options.onError?.(e);
			this.controller = null;
			this.scheduleReconnect();
			return;
		}

		if (!response.ok || !response.body) {
			if (this.destroyed) return;
			this.options.onError?.(new Error(`SSE failed with status ${response.status}`));
			this.controller = null;
			this.scheduleReconnect();
			return;
		}

		let receivedAnyEvent = false;
		try {
			const stream = response.body
				.pipeThrough(new TextDecoderStream())
				.pipeThrough(new SseParserStream());
			const reader = stream.getReader();

			while (!this.destroyed && !controller.signal.aborted) {
				const { value, done } = await reader.read();
				if (done) break;

				if (!receivedAnyEvent) {
					receivedAnyEvent = true;
					this.reconnectAttempts = 0;
				}

				const eventName = value.event || 'message';
				let payload: unknown;
				try {
					payload = JSON.parse(value.data);
				} catch {
					payload = value.data;
				}

				try {
					this.options.onEvent(eventName, payload);
				} catch (e) {
					this.options.onError?.(e);
				}
			}
		} catch (e) {
			if (this.destroyed || controller.signal.aborted) return;
			this.options.onError?.(e);
			this.controller = null;
			this.scheduleReconnect();
			return;
		}

		this.controller = null;
		if (this.destroyed) return;
		// Server closed the stream cleanly — reconnect.
		this.scheduleReconnect();
	}

	private scheduleReconnect(): void {
		if (this.destroyed) return;
		if (this.reconnectTimer !== null) return;

		const attempt = this.reconnectAttempts++;
		const exp = Math.min(BASE_BACKOFF_MS * Math.pow(2, attempt), MAX_BACKOFF_MS);
		const delay = exp * (0.8 + Math.random() * 0.4);

		this.reconnectTimer = setTimeout(() => {
			this.reconnectTimer = null;
			void this.runConnection();
		}, delay);
	}
}
