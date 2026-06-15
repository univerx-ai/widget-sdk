// Scroll emitter.
//
// Listens for `scroll` on the host page (capture, passive) and coalesces
// to one SCROLL frame per animation frame. The payload is the latest
// `window.scrollX / scrollY` at flush time — intermediate positions
// inside a single rAF tick are dropped.

import { FrameType } from '../frameParser';
import type { RelayClientHandle } from '../relayClient';
import type { SequenceTracker } from '../sequence';

export interface ScrollPayload {
	scrollX: number;
	scrollY: number;
}

export interface StartScrollEmitterOptions {
	relay: RelayClientHandle;
	sequence: SequenceTracker;
	/** Defaults to `window`. */
	target?: EventTarget;
	/** Override the scrollX/scrollY snapshot — defaults to global `window`. */
	view?: { scrollX: number; scrollY: number };
	schedule?: (flush: () => void) => void;
}

export interface ScrollEmitterHandle {
	stop(): void;
}

export function startScrollEmitter(opts: StartScrollEmitterOptions): ScrollEmitterHandle {
	const target: EventTarget =
		opts.target ?? (typeof window !== 'undefined' ? window : ({} as EventTarget));
	const schedule =
		opts.schedule ??
		((flush) => {
			if (typeof requestAnimationFrame !== 'undefined') {
				requestAnimationFrame(flush);
			} else {
				setTimeout(flush, 16);
			}
		});

	let stopped = false;
	let flushScheduled = false;
	let dirty = false;

	function readPosition(): ScrollPayload {
		if (opts.view) return { scrollX: opts.view.scrollX, scrollY: opts.view.scrollY };
		if (typeof window !== 'undefined') return { scrollX: window.scrollX, scrollY: window.scrollY };
		return { scrollX: 0, scrollY: 0 };
	}

	function flush() {
		flushScheduled = false;
		if (stopped) return;
		if (!dirty) return;
		dirty = false;
		const position = readPosition();
		opts.sequence.take();
		const payload = new TextEncoder().encode(JSON.stringify(position));
		void opts.relay.sendBinary({ frameType: FrameType.SCROLL, payload });
	}

	function onScroll() {
		if (stopped) return;
		dirty = true;
		if (!flushScheduled) {
			flushScheduled = true;
			schedule(flush);
		}
	}

	target.addEventListener('scroll', onScroll, { passive: true, capture: true });

	return {
		stop() {
			if (stopped) return;
			stopped = true;
			dirty = false;
			target.removeEventListener('scroll', onScroll, { capture: true } as EventListenerOptions);
		}
	};
}
