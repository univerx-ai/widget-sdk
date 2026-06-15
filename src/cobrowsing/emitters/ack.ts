// ACK heartbeat emitter.
//
// Both participants emit an ACK frame every 15 s. The frame's header
// sequence number is the heartbeat identifier; the payload is empty
// ("sequence-only payload" per CB-14 spec). The agent UI uses the
// receive-side timing to populate `CobrowsingStore.latencyMs`.

import { FrameType } from '../frameParser';
import type { RelayClientHandle } from '../relayClient';
import type { SequenceTracker } from '../sequence';

export interface StartAckHeartbeatOptions {
	relay: RelayClientHandle;
	sequence: SequenceTracker;
	intervalMs?: number;
	setTimer?: (cb: () => void, ms: number) => unknown;
	clearTimer?: (handle: unknown) => void;
}

export interface AckHeartbeatHandle {
	stop(): void;
}

export const DEFAULT_ACK_INTERVAL_MS = 15_000;

const EMPTY_PAYLOAD = new Uint8Array(0);

export function startAckHeartbeat(opts: StartAckHeartbeatOptions): AckHeartbeatHandle {
	const intervalMs = opts.intervalMs ?? DEFAULT_ACK_INTERVAL_MS;
	const setTimer =
		opts.setTimer ??
		((cb: () => void, ms: number) =>
			typeof setInterval !== 'undefined' ? setInterval(cb, ms) : (0 as unknown as number));
	const clearTimer =
		opts.clearTimer ??
		((handle: unknown) => {
			if (typeof clearInterval !== 'undefined' && handle !== undefined) {
				clearInterval(handle as ReturnType<typeof setInterval>);
			}
		});

	let stopped = false;

	function tick() {
		if (stopped) return;
		opts.sequence.take();
		void opts.relay.sendBinary({ frameType: FrameType.ACK, payload: EMPTY_PAYLOAD });
	}

	const handle = setTimer(tick, intervalMs);

	return {
		stop() {
			if (stopped) return;
			stopped = true;
			clearTimer(handle);
		}
	};
}
