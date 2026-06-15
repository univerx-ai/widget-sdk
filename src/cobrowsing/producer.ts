// SNAPSHOT + MUTATION producer driver.
//
// Composes `buildSnapshot` (one-shot on start / on reconnect) with the
// streaming `startObservers` pipeline. On start, the driver emits exactly
// one SNAPSHOT frame, then attaches the MutationObserver and forwards
// each batched `MutationFrame` as a MUTATION frame.
//
// Sequence numbers are assigned by the `RelayClient`'s internal
// `SequenceTracker` (CB-11 §3), so the producer's own `sequence: SequenceTracker`
// option exists for callers that need observability of the first frame's
// position — it is `reset()` on `notifyReconnect()` to mirror the relay
// client's reconnect contract (CB-03 §6: per-direction monotonic u32,
// resets at 1 on reconnect).

import { FrameType } from './frameParser';
import { startObservers, encodeMutationFrame, type MutationFrame } from './mutations';
import { buildSnapshot, NodeIdAllocator } from './snapshot';
import type { MaskingEngine } from './masking';
import type { RelayClientHandle } from './relayClient';
import type { SequenceTracker } from './sequence';

export interface StartProducerOptions {
	relay: RelayClientHandle;
	sequence: SequenceTracker;
	masking: MaskingEngine;
	/** Override root element. Defaults to `document.documentElement`. */
	root?: Element;
	/**
	 * Schedule the per-frame mutation flush. Defaults to
	 * `requestAnimationFrame`; tests pass a synchronous scheduler.
	 */
	mutationSchedule?: (flush: () => void) => void;
}

export interface ProducerHandle {
	/** Disconnect the observer and stop emitting frames. */
	stop(): void;
	/**
	 * Re-emit the SNAPSHOT, reset the local sequence tracker, and resume
	 * observing. The host wires this to the relay's `onStatusChange`
	 * transition into `connected` after a `reconnecting` interval.
	 */
	notifyReconnect(): Promise<void>;
}

export function startProducer(opts: StartProducerOptions): ProducerHandle {
	const { relay, sequence, masking } = opts;

	let allocator = new NodeIdAllocator();
	let stopObservers: (() => void) | null = null;
	let stopped = false;

	function attachObservers() {
		stopObservers = startObservers({
			root: opts.root,
			masking,
			allocator,
			onMutation: handleMutation,
			schedule: opts.mutationSchedule
		});
	}

	async function handleMutation(frame: MutationFrame) {
		if (stopped) return;
		if (
			(!frame.added || frame.added.length === 0) &&
			(!frame.removed || frame.removed.length === 0) &&
			(!frame.attrChanged || frame.attrChanged.length === 0) &&
			(!frame.textChanged || frame.textChanged.length === 0)
		) {
			return;
		}
		sequence.take();
		await relay.sendBinary({
			frameType: FrameType.MUTATION,
			payload: encodeMutationFrame(frame)
		});
	}

	async function emitSnapshot() {
		const payload = buildSnapshot({
			root: opts.root,
			masking,
			allocator
		});
		sequence.take();
		await relay.sendBinary({
			frameType: FrameType.SNAPSHOT,
			payload
		});
	}

	// Kick off the first snapshot and attach observers.
	emitSnapshot().then(() => {
		if (stopped) return;
		attachObservers();
	});

	return {
		stop() {
			stopped = true;
			if (stopObservers) {
				stopObservers();
				stopObservers = null;
			}
		},
		async notifyReconnect() {
			if (stopped) return;
			if (stopObservers) {
				stopObservers();
				stopObservers = null;
			}
			allocator = new NodeIdAllocator();
			sequence.reset();
			await emitSnapshot();
			if (stopped) return;
			attachObservers();
		}
	};
}
