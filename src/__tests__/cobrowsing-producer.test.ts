import { describe, it, expect } from 'vitest';
import { startProducer } from '../cobrowsing/producer';
import { FrameType } from '../cobrowsing/frameParser';
import { SequenceTracker } from '../cobrowsing/sequence';
import { createMaskingEngine } from '../cobrowsing/masking';
import type { RelayClientHandle, SendBinaryInput } from '../cobrowsing/relayClient';
import type { MaskingConfig } from '../cobrowsing/api';

function emptyMasking(): MaskingConfig {
	return {
		mask_selectors: [],
		block_selectors: [],
		auto_detect_credit_cards: false,
		auto_detect_ssn: false,
		auto_detect_email: false,
		auto_detect_phone: false
	};
}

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

function makeRoot(html: string): Element {
	const root = document.createElement('div');
	root.innerHTML = html;
	document.body.appendChild(root);
	return root;
}

function decodePayload(bytes: Uint8Array): unknown {
	return JSON.parse(new TextDecoder().decode(bytes));
}

describe('startProducer', () => {
	it('emits SNAPSHOT first, then MUTATION frames on DOM change', async () => {
		const relay = makeMockRelay();
		const sequence = new SequenceTracker();
		const masking = createMaskingEngine(emptyMasking());
		const root = makeRoot('<p>hello</p>');

		const scheduledFlushes: (() => void)[] = [];
		const handle = startProducer({
			relay,
			sequence,
			masking,
			root,
			mutationSchedule: (flush) => {
				scheduledFlushes.push(flush);
			}
		});

		// Let the initial snapshot resolve.
		await Promise.resolve();
		await Promise.resolve();

		expect(relay.sent).toHaveLength(1);
		expect(relay.sent[0].frameType).toBe(FrameType.SNAPSHOT);

		// Mutate the DOM. jsdom queues a microtask for MutationObserver.
		const span = document.createElement('span');
		span.textContent = 'added';
		root.appendChild(span);

		await Promise.resolve();
		// Drain the scheduled flush.
		while (scheduledFlushes.length > 0) {
			scheduledFlushes.shift()!();
		}
		await Promise.resolve();

		expect(relay.sent.length).toBeGreaterThanOrEqual(2);
		expect(relay.sent[1].frameType).toBe(FrameType.MUTATION);

		const decoded = decodePayload(relay.sent[1].payload) as {
			added?: { node: { tag: string } }[];
		};
		expect(decoded.added?.[0].node.tag).toBe('span');
		handle.stop();
	});

	it('first frame uses sequence number 1, MUTATION advances monotonically', async () => {
		const relay = makeMockRelay();
		const sequence = new SequenceTracker();
		const masking = createMaskingEngine(emptyMasking());
		const root = makeRoot('<p>hello</p>');

		const scheduledFlushes: (() => void)[] = [];
		const handle = startProducer({
			relay,
			sequence,
			masking,
			root,
			mutationSchedule: (flush) => {
				scheduledFlushes.push(flush);
			}
		});

		await Promise.resolve();
		await Promise.resolve();

		// First take is the SNAPSHOT — the producer's tracker is now at 2.
		// Mutate, flush.
		const span = document.createElement('span');
		root.appendChild(span);
		await Promise.resolve();
		while (scheduledFlushes.length > 0) scheduledFlushes.shift()!();
		await Promise.resolve();

		// One snapshot take + one mutation take.
		expect(sequence.take()).toBe(3);
		handle.stop();
	});

	it('notifyReconnect rebuilds the snapshot and resets the sequence', async () => {
		const relay = makeMockRelay();
		const sequence = new SequenceTracker();
		const masking = createMaskingEngine(emptyMasking());
		const root = makeRoot('<p>hello</p>');

		const scheduledFlushes: (() => void)[] = [];
		const handle = startProducer({
			relay,
			sequence,
			masking,
			root,
			mutationSchedule: (flush) => {
				scheduledFlushes.push(flush);
			}
		});
		await Promise.resolve();
		await Promise.resolve();

		// Advance the tracker.
		const span = document.createElement('span');
		root.appendChild(span);
		await Promise.resolve();
		while (scheduledFlushes.length > 0) scheduledFlushes.shift()!();
		await Promise.resolve();

		const sentBeforeReconnect = relay.sent.length;
		expect(sentBeforeReconnect).toBeGreaterThanOrEqual(2);

		await handle.notifyReconnect();

		// Sequence reset → next take is 2 (one taken by the reconnect SNAPSHOT).
		expect(sequence.take()).toBe(2);

		// A fresh SNAPSHOT frame appeared.
		expect(relay.sent.length).toBe(sentBeforeReconnect + 1);
		const lastSent = relay.sent[relay.sent.length - 1];
		expect(lastSent.frameType).toBe(FrameType.SNAPSHOT);
		handle.stop();
	});

	it('stop() halts further frame emission', async () => {
		const relay = makeMockRelay();
		const sequence = new SequenceTracker();
		const masking = createMaskingEngine(emptyMasking());
		const root = makeRoot('<p>hello</p>');

		const scheduledFlushes: (() => void)[] = [];
		const handle = startProducer({
			relay,
			sequence,
			masking,
			root,
			mutationSchedule: (flush) => {
				scheduledFlushes.push(flush);
			}
		});
		await Promise.resolve();
		await Promise.resolve();
		expect(relay.sent.length).toBe(1);

		handle.stop();

		const span = document.createElement('span');
		root.appendChild(span);
		await Promise.resolve();
		while (scheduledFlushes.length > 0) scheduledFlushes.shift()!();
		await Promise.resolve();

		expect(relay.sent.length).toBe(1);
	});

	it('emitted frames never contain script source or iframe contents', async () => {
		const relay = makeMockRelay();
		const sequence = new SequenceTracker();
		const masking = createMaskingEngine(emptyMasking());
		const root = makeRoot(
			'<div><script>alert(1)</script><iframe srcdoc="<p>inside</p>">x</iframe></div>'
		);

		const scheduledFlushes: (() => void)[] = [];
		const handle = startProducer({
			relay,
			sequence,
			masking,
			root,
			mutationSchedule: (flush) => {
				scheduledFlushes.push(flush);
			}
		});

		await Promise.resolve();
		await Promise.resolve();

		const allBytes = relay.sent.map((s) => new TextDecoder().decode(s.payload)).join('|');
		expect(allBytes).not.toContain('alert(1)');
		expect(allBytes).not.toContain('inside');
		handle.stop();
	});
});
