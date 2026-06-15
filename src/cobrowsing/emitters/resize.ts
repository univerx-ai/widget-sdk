// Resize emitter.
//
// Observes the host page's viewport via `ResizeObserver` on
// `document.documentElement` and a `resize` listener on `window`.
// Emits a single RESIZE frame after 200 ms of quiet — a trailing
// throttle so rapid drag-resize doesn't flood the relay.

import { FrameType } from '../frameParser';
import type { RelayClientHandle } from '../relayClient';
import type { SequenceTracker } from '../sequence';

export interface ResizePayload {
	innerWidth: number;
	innerHeight: number;
	dpr: number;
}

export interface StartResizeEmitterOptions {
	relay: RelayClientHandle;
	sequence: SequenceTracker;
	/** Defaults to `document.documentElement`. */
	root?: Element;
	/** Defaults to `window`. */
	target?: EventTarget;
	view?: { innerWidth: number; innerHeight: number; devicePixelRatio: number };
	throttleMs?: number;
	/**
	 * Inject `setTimeout`/`clearTimeout` so tests can drive the trailing
	 * flush deterministically without `vi.useFakeTimers()`.
	 */
	setTimer?: (cb: () => void, ms: number) => unknown;
	clearTimer?: (handle: unknown) => void;
}

export interface ResizeEmitterHandle {
	stop(): void;
}

const DEFAULT_THROTTLE_MS = 200;

export function startResizeEmitter(opts: StartResizeEmitterOptions): ResizeEmitterHandle {
	const target: EventTarget =
		opts.target ?? (typeof window !== 'undefined' ? window : ({} as EventTarget));
	const throttleMs = opts.throttleMs ?? DEFAULT_THROTTLE_MS;
	const setTimer =
		opts.setTimer ??
		((cb: () => void, ms: number) =>
			typeof setTimeout !== 'undefined' ? setTimeout(cb, ms) : (0 as unknown as number));
	const clearTimer =
		opts.clearTimer ??
		((handle: unknown) => {
			if (typeof clearTimeout !== 'undefined' && handle !== undefined) {
				clearTimeout(handle as ReturnType<typeof setTimeout>);
			}
		});

	let stopped = false;
	let pendingTimer: unknown = null;

	function readSize(): ResizePayload {
		if (opts.view) {
			return {
				innerWidth: opts.view.innerWidth,
				innerHeight: opts.view.innerHeight,
				dpr: opts.view.devicePixelRatio
			};
		}
		if (typeof window !== 'undefined') {
			return {
				innerWidth: window.innerWidth,
				innerHeight: window.innerHeight,
				dpr: window.devicePixelRatio
			};
		}
		return { innerWidth: 0, innerHeight: 0, dpr: 1 };
	}

	function fire() {
		pendingTimer = null;
		if (stopped) return;
		const size = readSize();
		opts.sequence.take();
		const payload = new TextEncoder().encode(JSON.stringify(size));
		void opts.relay.sendBinary({ frameType: FrameType.RESIZE, payload });
	}

	function schedule() {
		if (stopped) return;
		if (pendingTimer !== null) clearTimer(pendingTimer);
		pendingTimer = setTimer(fire, throttleMs);
	}

	target.addEventListener('resize', schedule, { passive: true });

	let observer: ResizeObserver | null = null;
	if (typeof ResizeObserver !== 'undefined') {
		observer = new ResizeObserver(() => schedule());
		const root = opts.root ?? (typeof document !== 'undefined' ? document.documentElement : null);
		if (root) observer.observe(root);
	}

	return {
		stop() {
			if (stopped) return;
			stopped = true;
			if (pendingTimer !== null) {
				clearTimer(pendingTimer);
				pendingTimer = null;
			}
			target.removeEventListener('resize', schedule);
			if (observer) {
				observer.disconnect();
				observer = null;
			}
		}
	};
}
