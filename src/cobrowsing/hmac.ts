// Mirror of agent src/lib/realtime/hmac.ts; keep in sync.
//
// HMAC-SHA256 verification + signing for co-browsing relay frames.
// Uses Web Crypto API (crypto.subtle) for all operations.

/** HMAC key handle, imported once per session. */
export interface HmacSession {
	/** Verify a frame's HMAC signature. Returns true if valid. */
	verify(signed: Uint8Array, hmac: Uint8Array): Promise<boolean>;
	/** Produce a 32-byte HMAC-SHA256 tag over `signed`. */
	sign(signed: Uint8Array): Promise<Uint8Array>;
	/**
	 * Raw CryptoKey usable with `buildSignedFrame` (one fewer `subtle.sign`
	 * round-trip per frame on the producer hot path). Imported separately
	 * from the verify key because Web Crypto rejects multi-usage HMAC keys
	 * when `extractable=false`.
	 */
	signingKey: CryptoKey;
}

/**
 * Import an HMAC key from raw bytes and return a session handle.
 * The key is imported twice — once with `['verify']` for inbound frames
 * and once with `['sign']` for outbound — because Web Crypto disallows
 * combining both usages on a non-extractable key.
 */
export async function createHmacSession(keyBytes: Uint8Array): Promise<HmacSession> {
	const algorithm = { name: 'HMAC', hash: 'SHA-256' } as const;
	const keyBuffer = keyBytes as unknown as ArrayBuffer;

	const verifyKey = await crypto.subtle.importKey('raw', keyBuffer, algorithm, false, ['verify']);
	const signingKey = await crypto.subtle.importKey('raw', keyBuffer, algorithm, false, ['sign']);

	return {
		signingKey,
		async verify(signed: Uint8Array, hmac: Uint8Array): Promise<boolean> {
			return crypto.subtle.verify(
				'HMAC',
				verifyKey,
				hmac as unknown as ArrayBuffer,
				signed as unknown as ArrayBuffer
			);
		},
		async sign(signed: Uint8Array): Promise<Uint8Array> {
			const tag = await crypto.subtle.sign('HMAC', signingKey, signed as unknown as ArrayBuffer);
			return new Uint8Array(tag);
		}
	};
}

/**
 * Tracks consecutive HMAC failures.
 * After `threshold` consecutive failures, triggers a reconnect callback.
 */
export class HmacFailureTracker {
	private consecutiveFailures = 0;

	constructor(
		private readonly threshold: number,
		private readonly onThresholdReached: () => void
	) {}

	/** Record a successful verification — resets the counter. */
	recordSuccess(): void {
		this.consecutiveFailures = 0;
	}

	/** Record a failed verification. Returns true if threshold was reached. */
	recordFailure(): boolean {
		this.consecutiveFailures++;
		if (this.consecutiveFailures >= this.threshold) {
			this.consecutiveFailures = 0;
			this.onThresholdReached();
			return true;
		}
		return false;
	}

	/** Reset the counter (e.g., on reconnect). */
	reset(): void {
		this.consecutiveFailures = 0;
	}
}
