// Cursor emitter.
//
// Listens for `mousemove` on the host page and emits CURSOR frames at
// most once per animation frame (~60 Hz natural cap; effectively the
// spec's "30 Hz via rAF" budget — at any rAF tick we emit at most one
// frame regardless of how many mousemoves were buffered). Coordinates
// are CSS pixels viewport-relative (`clientX/clientY`).
//
// Pauses while `document.hidden === true`; the latest position is
// dropped, not queued, so we don't burst on tab return.

import { FrameType } from '../frameParser';
import type { RelayClientHandle } from '../relayClient';
import type { SequenceTracker } from '../sequence';

export interface CursorPayload {
	x: number;
	y: number;
}

export interface StartCursorEmitterOptions {
	relay: RelayClientHandle;
	sequence: SequenceTracker;
	/** Defaults to `window`. */
	target?: EventTarget;
	/** Defaults to global `document` — tests inject a stub. */
	doc?: Pick<Document, 'hidden'>;
	/**
	 * Schedule a flush of the latest mousemove. Defaults to
	 * `requestAnimationFrame`; tests inject a manual scheduler so they
	 * control how many flushes fire.
	 */
	schedule?: (flush: () => void) => void;
}

export interface CursorEmitterHandle {
	stop(): void;
}

export function startCursorEmitter(opts: StartCursorEmitterOptions): CursorEmitterHandle {
	const target: EventTarget =
		opts.target ?? (typeof window !== 'undefined' ? window : ({} as EventTarget));
	const doc: Pick<Document, 'hidden'> =
		opts.doc ?? (typeof document !== 'undefined' ? document : ({ hidden: false } as Document));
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
	let pending: CursorPayload | null = null;
	let flushScheduled = false;

	function flush() {
		flushScheduled = false;
		if (stopped) return;
		if (doc.hidden) {
			pending = null;
			return;
		}
		if (!pending) return;
		const { x, y } = pending;
		pending = null;
		opts.sequence.take();
		const payload = new TextEncoder().encode(JSON.stringify({ x, y }));
		void opts.relay.sendBinary({ frameType: FrameType.CURSOR, payload });
	}

	function onMouseMove(event: Event) {
		if (stopped) return;
		if (doc.hidden) return;
		const me = event as MouseEvent;
		pending = { x: me.clientX, y: me.clientY };
		if (!flushScheduled) {
			flushScheduled = true;
			schedule(flush);
		}
	}

	target.addEventListener('mousemove', onMouseMove, { passive: true, capture: true });

	return {
		stop() {
			if (stopped) return;
			stopped = true;
			pending = null;
			target.removeEventListener('mousemove', onMouseMove, {
				capture: true
			} as EventListenerOptions);
		}
	};
}
