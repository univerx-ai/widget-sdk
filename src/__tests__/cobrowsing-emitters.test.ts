import { describe, it, expect } from 'vitest';
import { startCursorEmitter } from '../cobrowsing/emitters/cursor';
import { startScrollEmitter } from '../cobrowsing/emitters/scroll';
import { startResizeEmitter } from '../cobrowsing/emitters/resize';
import { startAckHeartbeat } from '../cobrowsing/emitters/ack';
import { FrameType } from '../cobrowsing/frameParser';
import { SequenceTracker } from '../cobrowsing/sequence';
import type { RelayClientHandle, SendBinaryInput } from '../cobrowsing/relayClient';

interface MockRelay extends RelayClientHandle {
	sent: { frameType: number; payload: Uint8Array }[];
}

function makeMockRelay(): MockRelay {
	const sent: { frameType: number; payload: Uint8Array }[] = [];
	return {
		sent,
		async sendBinary(input: SendBinaryInput) {
			sent.push({ frameType: input.frameType, payload: input.payload });
		},
		disconnect() {},
		getStatus() {
			return 'connected';
		}
	} as MockRelay;
}

function decodeJson(bytes: Uint8Array): unknown {
	return JSON.parse(new TextDecoder().decode(bytes));
}

describe('startCursorEmitter', () => {
	it('coalesces 100 mousemove events into <=30 frames', async () => {
		const relay = makeMockRelay();
		const sequence = new SequenceTracker();
		const target = new EventTarget();
		const flushes: (() => void)[] = [];

		const handle = startCursorEmitter({
			relay,
			sequence,
			target,
			doc: { hidden: false },
			schedule: (cb) => flushes.push(cb)
		});

		for (let i = 0; i < 100; i++) {
			target.dispatchEvent(new MouseEvent('mousemove', { clientX: i, clientY: i * 2 }));
		}

		// All 100 events are buffered under a single scheduled flush.
		expect(flushes.length).toBe(1);
		flushes.shift()!();
		await Promise.resolve();

		expect(relay.sent.length).toBe(1);
		expect(relay.sent.length).toBeLessThanOrEqual(30);
		expect(relay.sent[0].frameType).toBe(FrameType.CURSOR);

		const { x, y } = decodeJson(relay.sent[0].payload) as { x: number; y: number };
		expect(x).toBe(99);
		expect(y).toBe(198);
		handle.stop();
	});

	it('drops the latest position when document.hidden is true', async () => {
		const relay = makeMockRelay();
		const sequence = new SequenceTracker();
		const target = new EventTarget();
		const flushes: (() => void)[] = [];
		const doc = { hidden: false };

		const handle = startCursorEmitter({
			relay,
			sequence,
			target,
			doc,
			schedule: (cb) => flushes.push(cb)
		});

		target.dispatchEvent(new MouseEvent('mousemove', { clientX: 5, clientY: 5 }));
		doc.hidden = true;

		// Even the already-buffered move is dropped on flush when hidden.
		flushes.shift()!();
		await Promise.resolve();
		expect(relay.sent.length).toBe(0);

		// New events are also ignored.
		target.dispatchEvent(new MouseEvent('mousemove', { clientX: 9, clientY: 9 }));
		expect(flushes.length).toBe(0);
		handle.stop();
	});

	it('stop() removes the listener', async () => {
		const relay = makeMockRelay();
		const sequence = new SequenceTracker();
		const target = new EventTarget();
		const flushes: (() => void)[] = [];

		const handle = startCursorEmitter({
			relay,
			sequence,
			target,
			doc: { hidden: false },
			schedule: (cb) => flushes.push(cb)
		});

		handle.stop();
		target.dispatchEvent(new MouseEvent('mousemove', { clientX: 1, clientY: 1 }));
		expect(flushes.length).toBe(0);
		expect(relay.sent.length).toBe(0);
	});
});

describe('startScrollEmitter', () => {
	it('coalesces 100 scroll events into 1 frame per animation frame', async () => {
		const relay = makeMockRelay();
		const sequence = new SequenceTracker();
		const target = new EventTarget();
		const flushes: (() => void)[] = [];

		let scrollX = 0;
		let scrollY = 0;
		const view = {
			get scrollX() {
				return scrollX;
			},
			get scrollY() {
				return scrollY;
			}
		};

		const handle = startScrollEmitter({
			relay,
			sequence,
			target,
			view,
			schedule: (cb) => flushes.push(cb)
		});

		for (let i = 0; i < 100; i++) {
			scrollX = i;
			scrollY = i * 3;
			target.dispatchEvent(new Event('scroll'));
		}

		expect(flushes.length).toBe(1);
		flushes.shift()!();
		await Promise.resolve();
		expect(relay.sent.length).toBe(1);
		expect(relay.sent[0].frameType).toBe(FrameType.SCROLL);
		const decoded = decodeJson(relay.sent[0].payload) as {
			scrollX: number;
			scrollY: number;
		};
		expect(decoded.scrollX).toBe(99);
		expect(decoded.scrollY).toBe(297);
		handle.stop();
	});

	it('re-schedules a flush only when a new scroll arrives', async () => {
		const relay = makeMockRelay();
		const sequence = new SequenceTracker();
		const target = new EventTarget();
		const flushes: (() => void)[] = [];

		const handle = startScrollEmitter({
			relay,
			sequence,
			target,
			view: { scrollX: 0, scrollY: 0 },
			schedule: (cb) => flushes.push(cb)
		});

		target.dispatchEvent(new Event('scroll'));
		expect(flushes.length).toBe(1);
		flushes.shift()!();
		await Promise.resolve();
		expect(relay.sent.length).toBe(1);

		// Without a new scroll, no new flush is scheduled.
		expect(flushes.length).toBe(0);

		target.dispatchEvent(new Event('scroll'));
		expect(flushes.length).toBe(1);
		handle.stop();
	});
});

describe('startResizeEmitter', () => {
	it('emits exactly one RESIZE frame on the trailing edge of the throttle', async () => {
		const relay = makeMockRelay();
		const sequence = new SequenceTracker();
		const target = new EventTarget();

		const timers: { cb: () => void; ms: number }[] = [];
		let nextHandle = 1;
		const setTimer = (cb: () => void, ms: number): unknown => {
			const id = nextHandle++;
			timers.push({ cb, ms });
			return id;
		};
		const clearTimer = (handle: unknown) => {
			// Remove the most recent timer matching this handle — fine for tests.
			void handle;
			timers.shift();
		};

		const handle = startResizeEmitter({
			relay,
			sequence,
			target,
			view: { innerWidth: 800, innerHeight: 600, devicePixelRatio: 2 },
			throttleMs: 200,
			setTimer,
			clearTimer
		});

		// Rapid burst.
		for (let i = 0; i < 10; i++) target.dispatchEvent(new Event('resize'));

		// Only the most recent scheduled timer matters.
		expect(timers.length).toBeGreaterThan(0);
		const trailing = timers[timers.length - 1];
		expect(trailing.ms).toBe(200);
		trailing.cb();
		await Promise.resolve();

		expect(relay.sent.length).toBe(1);
		expect(relay.sent[0].frameType).toBe(FrameType.RESIZE);
		const decoded = decodeJson(relay.sent[0].payload) as {
			innerWidth: number;
			innerHeight: number;
			dpr: number;
		};
		expect(decoded).toEqual({ innerWidth: 800, innerHeight: 600, dpr: 2 });

		handle.stop();
	});

	it('stop() clears the pending timer', () => {
		const relay = makeMockRelay();
		const sequence = new SequenceTracker();
		const target = new EventTarget();

		let cleared = 0;
		const setTimer = () => 1;
		const clearTimer = () => {
			cleared++;
		};

		const handle = startResizeEmitter({
			relay,
			sequence,
			target,
			view: { innerWidth: 0, innerHeight: 0, devicePixelRatio: 1 },
			throttleMs: 200,
			setTimer,
			clearTimer
		});

		target.dispatchEvent(new Event('resize'));
		handle.stop();
		expect(cleared).toBeGreaterThanOrEqual(1);
	});
});

describe('startAckHeartbeat', () => {
	it('emits an ACK frame each interval tick', async () => {
		const relay = makeMockRelay();
		const sequence = new SequenceTracker();

		let storedTick: (() => void) | null = null;
		const setTimer = (cb: () => void) => {
			storedTick = cb;
			return 'h';
		};
		const clearTimer = () => {};

		const handle = startAckHeartbeat({
			relay,
			sequence,
			intervalMs: 15_000,
			setTimer,
			clearTimer
		});

		expect(storedTick).toBeTypeOf('function');
		storedTick!();
		storedTick!();
		await Promise.resolve();

		expect(relay.sent.length).toBe(2);
		expect(relay.sent[0].frameType).toBe(FrameType.ACK);
		expect(relay.sent[0].payload.byteLength).toBe(0);
		// Sequence advanced once per tick.
		expect(sequence.take()).toBe(3);
		handle.stop();
	});

	it('stop() halts further emission', async () => {
		const relay = makeMockRelay();
		const sequence = new SequenceTracker();

		let storedTick: (() => void) | null = null;
		const handle = startAckHeartbeat({
			relay,
			sequence,
			setTimer: (cb) => {
				storedTick = cb;
				return 'h';
			},
			clearTimer: () => {}
		});

		handle.stop();
		storedTick!();
		await Promise.resolve();
		expect(relay.sent.length).toBe(0);
	});
});
