import { describe, it, expect } from 'vitest';
import { startObservers, type MutationFrame } from '../cobrowsing/mutations';
import { NodeIdAllocator, buildSnapshot } from '../cobrowsing/snapshot';
import { createMaskingEngine } from '../cobrowsing/masking';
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

/** Synchronously fire pending MutationObserver records. */
function flushMutations() {
	// jsdom's MutationObserver is queued; trigger it by waiting a microtask.
	return Promise.resolve();
}

interface Harness {
	root: Element;
	allocator: NodeIdAllocator;
	scheduledFlushes: (() => void)[];
	frames: MutationFrame[];
	stop: () => void;
}

function makeHarness(config: MaskingConfig = emptyMasking()): Harness {
	const root = document.createElement('div');
	root.innerHTML = '<p data-id="anchor">anchor</p>';
	document.body.appendChild(root);

	const allocator = new NodeIdAllocator();
	const masking = createMaskingEngine(config);

	// Pre-populate the allocator with the existing tree by building one
	// snapshot — mirrors how `producer.ts` orders the calls.
	buildSnapshot({ root, allocator, masking });

	const scheduledFlushes: (() => void)[] = [];
	const frames: MutationFrame[] = [];

	const stop = startObservers({
		root,
		masking,
		allocator,
		onMutation: (frame) => frames.push(frame),
		schedule: (flush) => {
			scheduledFlushes.push(flush);
		}
	});

	return { root, allocator, scheduledFlushes, frames, stop };
}

function drainScheduled(h: Harness) {
	while (h.scheduledFlushes.length > 0) {
		const fn = h.scheduledFlushes.shift()!;
		fn();
	}
}

describe('startObservers', () => {
	it('records ADD with the correct parentNodeId', async () => {
		const h = makeHarness();
		const parentId = h.allocator.lookup(h.root)!;

		const newEl = document.createElement('span');
		newEl.textContent = 'added';
		h.root.appendChild(newEl);

		await flushMutations();
		drainScheduled(h);

		expect(h.frames).toHaveLength(1);
		expect(h.frames[0].added).toBeDefined();
		expect(h.frames[0].added).toHaveLength(1);
		expect(h.frames[0].added![0].parentNodeId).toBe(parentId);
		const node = h.frames[0].added![0].node;
		expect(typeof node).toBe('object');
		if (typeof node !== 'string') {
			expect(node.tag).toBe('span');
			expect(node.children).toEqual(['added']);
		}
		h.stop();
	});

	it('records REMOVED with the original nodeId', async () => {
		const h = makeHarness();
		const anchor = h.root.querySelector('[data-id="anchor"]')!;
		const anchorId = h.allocator.lookup(anchor)!;

		anchor.remove();

		await flushMutations();
		drainScheduled(h);

		expect(h.frames[0].removed).toEqual([{ nodeId: anchorId }]);
		h.stop();
	});

	it('records ATTR changes', async () => {
		const h = makeHarness();
		const anchor = h.root.querySelector('[data-id="anchor"]')!;
		const anchorId = h.allocator.lookup(anchor)!;

		anchor.setAttribute('data-flag', 'on');

		await flushMutations();
		drainScheduled(h);

		expect(h.frames[0].attrChanged).toEqual([{ nodeId: anchorId, attr: 'data-flag', value: 'on' }]);
		h.stop();
	});

	it('records TEXT changes', async () => {
		const h = makeHarness();
		const anchor = h.root.querySelector('[data-id="anchor"]')!;
		const textNode = anchor.firstChild!;
		const textId = h.allocator.lookup(textNode);
		// Text node id is allocated during snapshot — but the snapshot
		// returns text nodes as strings (no id). The mutations module
		// allocates id on first lookup; mirror that here.
		// jsdom keeps a stable reference for character data mutations.

		textNode.nodeValue = 'changed';

		await flushMutations();
		drainScheduled(h);

		// Either lookup returned an id (allocator saw it) or the mutation
		// records a synthesized id — either way one entry must surface.
		if (textId !== null) {
			expect(h.frames[0].textChanged?.[0].nodeId).toBe(textId);
		}
		expect(h.frames[0].textChanged?.[0].value).toBe('changed');
		h.stop();
	});

	it('drops mutations inside a blocked selector', async () => {
		const h = makeHarness({
			mask_selectors: [],
			block_selectors: ['.secret'],
			auto_detect_credit_cards: false,
			auto_detect_ssn: false,
			auto_detect_email: false,
			auto_detect_phone: false
		});

		const blocked = document.createElement('section');
		blocked.className = 'secret';
		h.root.appendChild(blocked);

		await flushMutations();
		drainScheduled(h);
		h.frames.length = 0;

		// Mutate inside the blocked subtree.
		const child = document.createElement('span');
		child.textContent = 'private';
		blocked.appendChild(child);

		await flushMutations();
		drainScheduled(h);

		const allJson = h.frames.map((f) => JSON.stringify(f)).join('|');
		expect(allJson).not.toContain('private');
		h.stop();
	});

	it('batches multiple records into one MutationFrame per flush', async () => {
		const h = makeHarness();

		const a = document.createElement('span');
		const b = document.createElement('span');
		a.textContent = 'a';
		b.textContent = 'b';
		h.root.appendChild(a);
		h.root.appendChild(b);

		await flushMutations();
		// Only one scheduled flush should have been queued.
		expect(h.scheduledFlushes.length).toBe(1);
		drainScheduled(h);

		expect(h.frames).toHaveLength(1);
		expect(h.frames[0].added).toHaveLength(2);
		h.stop();
	});

	it('disposer disconnects and cancels pending flushes', async () => {
		const h = makeHarness();
		h.stop();
		const newEl = document.createElement('span');
		h.root.appendChild(newEl);
		await flushMutations();
		drainScheduled(h);
		expect(h.frames).toHaveLength(0);
	});

	it('masks text changes inside a masked selector', async () => {
		const h = makeHarness({
			mask_selectors: ['.sensitive'],
			block_selectors: [],
			auto_detect_credit_cards: false,
			auto_detect_ssn: false,
			auto_detect_email: false,
			auto_detect_phone: false
		});

		const div = document.createElement('div');
		div.className = 'sensitive';
		const textNode = document.createTextNode('initial');
		div.appendChild(textNode);
		h.root.appendChild(div);

		await flushMutations();
		drainScheduled(h);
		h.frames.length = 0;

		textNode.nodeValue = 'mycardno';

		await flushMutations();
		drainScheduled(h);

		const json = h.frames.map((f) => JSON.stringify(f)).join('|');
		expect(json).not.toContain('mycardno');
		// Masked text retains length.
		expect(json).toContain('•'.repeat('mycardno'.length));
		h.stop();
	});
});
