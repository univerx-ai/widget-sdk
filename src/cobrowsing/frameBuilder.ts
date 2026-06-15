// Mirror of agent src/lib/realtime/frameBuilder.ts; keep in sync.
//
// Produces bytes identical to the Rust canonical reference at
// `crates/relay/src/hmac.rs::sign_frame` (CB-08):
//
//   version(u8=1) | frame_type(u8) | sequence(u32 BE) | reserved(u16 BE=0)
//     | payload | HMAC-SHA256(key, header||payload)
//
// Cross-language byte equality is pinned by the agent's
// __fixtures__/canonical-frames.json — the widget tests assert against
// the same expected bytes.

import {
	FrameType,
	HEADER_SIZE,
	HMAC_SIZE,
	MAX_PAYLOAD_SIZE,
	PROTOCOL_VERSION
} from './frameParser';

export interface FrameBuilderInput {
	frameType: FrameType;
	sequence: number;
	payload: Uint8Array;
}

/**
 * Build and HMAC-sign a canonical v1 frame.
 *
 * @param key  CryptoKey imported with usage `['sign']` (see
 *             `HmacSession.signingKey`). Web Crypto disallows pairing
 *             `'sign'` with `'verify'` on a non-extractable key.
 * @param input Frame type, monotonic sequence number, and raw payload bytes.
 * @returns Wire-ready Uint8Array of length `8 + payload.byteLength + 32`.
 */
export async function buildSignedFrame(
	key: CryptoKey,
	input: FrameBuilderInput
): Promise<Uint8Array> {
	const payloadLen = input.payload.byteLength;
	if (payloadLen > MAX_PAYLOAD_SIZE) {
		throw new RangeError(
			`payload exceeds MAX_PAYLOAD_SIZE (${MAX_PAYLOAD_SIZE} bytes): ${payloadLen}`
		);
	}
	if (!Number.isInteger(input.sequence) || input.sequence < 0 || input.sequence > 0xffffffff) {
		throw new RangeError(`sequence out of u32 range: ${input.sequence}`);
	}

	const totalLen = HEADER_SIZE + payloadLen + HMAC_SIZE;
	const buffer = new ArrayBuffer(totalLen);
	const view = new DataView(buffer);
	view.setUint8(0, PROTOCOL_VERSION);
	view.setUint8(1, input.frameType);
	view.setUint32(2, input.sequence, false);
	view.setUint16(6, 0, false);
	new Uint8Array(buffer, HEADER_SIZE, payloadLen).set(input.payload);

	const signed = new Uint8Array(buffer, 0, HEADER_SIZE + payloadLen);
	const sig = new Uint8Array(
		await crypto.subtle.sign('HMAC', key, signed as unknown as ArrayBuffer)
	);
	new Uint8Array(buffer, HEADER_SIZE + payloadLen, HMAC_SIZE).set(sig);

	return new Uint8Array(buffer);
}
