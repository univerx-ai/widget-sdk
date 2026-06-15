// Mirror of agent src/lib/realtime/frameParser.ts; keep in sync.
//
// Protocol reference: docs/realtime/cobrowsing-protocol-v1.md
//
// Canonical co-browsing v1 binary frame parser.
//
//   [0]       version    (u8)  = 0x01
//   [1]       frame_type (u8)  = 0x01..0x07
//   [2..6]    sequence   (u32 BE)
//   [6..8]    reserved   (u16 BE) — MUST be 0
//   [8..N-32] payload    bytes — implicit length = total - 8 - 32
//   [N-32..N] hmac       (HMAC-SHA256 over bytes [0..N-32])
//
// Rust reference: crates/relay/src/protocol.rs (CB-05). The widget SDK
// MUST emit byte-identical frames; this parser is the inverse of that
// wire format.

export const PROTOCOL_VERSION = 1;
export const HEADER_SIZE = 8;
export const HMAC_SIZE = 32;
export const MIN_FRAME_SIZE = HEADER_SIZE + HMAC_SIZE;
export const MAX_PAYLOAD_SIZE = 32 * 1024;
export const MAX_FRAME_SIZE = HEADER_SIZE + MAX_PAYLOAD_SIZE + HMAC_SIZE;

/** Unified 7-variant frame type enum (CB-03 Decision 2). */
export const FrameType = {
	SNAPSHOT: 0x01,
	MUTATION: 0x02,
	SCROLL: 0x03,
	RESIZE: 0x04,
	CURSOR: 0x05,
	INPUT: 0x06,
	ACK: 0x07
} as const;

export type FrameType = (typeof FrameType)[keyof typeof FrameType];

/** Decoded relay frame surfaced to consumers (HMAC stripped). */
export interface RelayFrame {
	frameType: FrameType;
	sequence: number;
	payload: Uint8Array;
}

/** Raw parsed frame including HMAC and signed slice (pre-verification). */
export interface ParsedRawFrame {
	version: number;
	frameType: FrameType;
	sequence: number;
	payload: Uint8Array;
	/** Trailing 32-byte HMAC-SHA256 tag. */
	hmac: Uint8Array;
	/** Bytes [0..N-32] — header + payload, the MAC input. */
	signed: Uint8Array;
}

export function isKnownFrameType(value: number): value is FrameType {
	return (
		value === FrameType.SNAPSHOT ||
		value === FrameType.MUTATION ||
		value === FrameType.SCROLL ||
		value === FrameType.RESIZE ||
		value === FrameType.CURSOR ||
		value === FrameType.INPUT ||
		value === FrameType.ACK
	);
}

/**
 * Parse a canonical v1 binary frame without verifying HMAC.
 * Returns null for any structural rejection (size, version, frame type,
 * reserved bits, oversized payload).
 */
export function parseFrame(buffer: ArrayBuffer): ParsedRawFrame | null {
	if (buffer.byteLength < MIN_FRAME_SIZE) return null;
	if (buffer.byteLength > MAX_FRAME_SIZE) return null;

	const view = new DataView(buffer);

	const version = view.getUint8(0);
	if (version !== PROTOCOL_VERSION) return null;

	const frameType = view.getUint8(1);
	if (!isKnownFrameType(frameType)) return null;

	const sequence = view.getUint32(2, false);

	const reserved = view.getUint16(6, false);
	if (reserved !== 0) return null;

	const payloadLength = buffer.byteLength - MIN_FRAME_SIZE;
	if (payloadLength > MAX_PAYLOAD_SIZE) return null;

	const payload = new Uint8Array(buffer, HEADER_SIZE, payloadLength);
	const hmac = new Uint8Array(buffer, HEADER_SIZE + payloadLength, HMAC_SIZE);
	const signed = new Uint8Array(buffer, 0, HEADER_SIZE + payloadLength);

	return { version, frameType, sequence, payload, hmac, signed };
}
