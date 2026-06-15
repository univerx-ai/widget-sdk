import { describe, it, expect } from 'vitest';
import { createInputHandler, type InputAction } from '../cobrowsing/handlers/input';
import { createMaskingEngine } from '../cobrowsing/masking';
import { NodeIdAllocator } from '../cobrowsing/snapshot';
import type { MaskingConfig } from '../cobrowsing/api';

function makeMasking(extra?: Partial<MaskingConfig>): MaskingConfig {
	return {
		mask_selectors: [],
		block_selectors: [],
		auto_detect_credit_cards: false,
		auto_detect_ssn: false,
		auto_detect_email: false,
		auto_detect_phone: false,
		...extra
	};
}

function encode(action: InputAction): Uint8Array {
	return new TextEncoder().encode(JSON.stringify(action));
}

describe('createInputHandler', () => {
	it('dispatches a click event on the target node', () => {
		const allocator = new NodeIdAllocator();
		const button = document.createElement('button');
		document.body.appendChild(button);
		const id = allocator.idFor(button);

		let clicks = 0;
		button.addEventListener('click', () => clicks++);

		const handler = createInputHandler({
			resolveNode: (n) => allocator.nodeFor(n),
			masking: createMaskingEngine(makeMasking()),
			isControlGranted: () => true
		});

		const applied = handler.handlePayload(encode({ action: 'click', nodeId: id }));
		expect(applied).toBe(true);
		expect(clicks).toBe(1);
		button.remove();
	});

	it('writes value + dispatches input event for input fields', () => {
		const allocator = new NodeIdAllocator();
		const input = document.createElement('input');
		document.body.appendChild(input);
		const id = allocator.idFor(input);

		let lastInputValue: string | null = null;
		input.addEventListener('input', () => {
			lastInputValue = input.value;
		});

		const handler = createInputHandler({
			resolveNode: (n) => allocator.nodeFor(n),
			masking: createMaskingEngine(makeMasking()),
			isControlGranted: () => true
		});

		const applied = handler.handlePayload(encode({ action: 'input', nodeId: id, value: 'hello' }));
		expect(applied).toBe(true);
		expect(input.value).toBe('hello');
		expect(lastInputValue).toBe('hello');
		input.remove();
	});

	it('dispatches keydown with the given key', () => {
		const allocator = new NodeIdAllocator();
		const target = document.createElement('div');
		document.body.appendChild(target);
		const id = allocator.idFor(target);

		const keys: string[] = [];
		target.addEventListener('keydown', (ev) => keys.push((ev as KeyboardEvent).key));

		const handler = createInputHandler({
			resolveNode: (n) => allocator.nodeFor(n),
			masking: createMaskingEngine(makeMasking()),
			isControlGranted: () => true
		});

		const applied = handler.handlePayload(encode({ action: 'keydown', nodeId: id, key: 'Enter' }));
		expect(applied).toBe(true);
		expect(keys).toEqual(['Enter']);
		target.remove();
	});

	it('drops actions when control is not granted', () => {
		const allocator = new NodeIdAllocator();
		const button = document.createElement('button');
		document.body.appendChild(button);
		const id = allocator.idFor(button);

		let clicks = 0;
		button.addEventListener('click', () => clicks++);

		const handler = createInputHandler({
			resolveNode: (n) => allocator.nodeFor(n),
			masking: createMaskingEngine(makeMasking()),
			isControlGranted: () => false
		});

		const applied = handler.handlePayload(encode({ action: 'click', nodeId: id }));
		expect(applied).toBe(false);
		expect(clicks).toBe(0);
		button.remove();
	});

	it('rejects actions targeting a blocked-selector node', () => {
		const allocator = new NodeIdAllocator();
		const blocked = document.createElement('div');
		blocked.className = 'secret-zone';
		document.body.appendChild(blocked);
		const id = allocator.idFor(blocked);

		let clicks = 0;
		blocked.addEventListener('click', () => clicks++);

		const handler = createInputHandler({
			resolveNode: (n) => allocator.nodeFor(n),
			masking: createMaskingEngine(makeMasking({ block_selectors: ['.secret-zone'] })),
			isControlGranted: () => true
		});

		const applied = handler.handlePayload(encode({ action: 'click', nodeId: id }));
		expect(applied).toBe(false);
		expect(clicks).toBe(0);
		blocked.remove();
	});

	it('rejects actions targeting a masked node', () => {
		const allocator = new NodeIdAllocator();
		const pw = document.createElement('input');
		pw.type = 'password';
		document.body.appendChild(pw);
		const id = allocator.idFor(pw);

		const handler = createInputHandler({
			resolveNode: (n) => allocator.nodeFor(n),
			masking: createMaskingEngine(makeMasking()),
			isControlGranted: () => true
		});

		const applied = handler.handlePayload(encode({ action: 'input', nodeId: id, value: 'p@ss' }));
		expect(applied).toBe(false);
		expect(pw.value).toBe('');
		pw.remove();
	});

	it('rejects actions targeting nodes inside an iframe', () => {
		const allocator = new NodeIdAllocator();
		const frame = document.createElement('iframe');
		document.body.appendChild(frame);
		const inner = document.createElement('button');
		// We can't easily put this inside the iframe document in jsdom,
		// so simulate by attaching the button as a child of the iframe
		// element — `isInsideIframe` walks ancestors looking for IFRAME.
		frame.appendChild(inner);
		const id = allocator.idFor(inner);

		let clicks = 0;
		inner.addEventListener('click', () => clicks++);

		const handler = createInputHandler({
			resolveNode: (n) => allocator.nodeFor(n),
			masking: createMaskingEngine(makeMasking()),
			isControlGranted: () => true
		});

		const applied = handler.handlePayload(encode({ action: 'click', nodeId: id }));
		expect(applied).toBe(false);
		expect(clicks).toBe(0);
		frame.remove();
	});

	it('drops malformed payloads', () => {
		const handler = createInputHandler({
			resolveNode: () => null,
			masking: createMaskingEngine(makeMasking()),
			isControlGranted: () => true
		});

		expect(handler.handlePayload(new TextEncoder().encode('not json'))).toBe(false);
		expect(handler.handlePayload(new TextEncoder().encode('{}'))).toBe(false);
		expect(handler.handlePayload(new TextEncoder().encode('null'))).toBe(false);
		expect(handler.handlePayload(new TextEncoder().encode('{"action":"click","nodeId":"x"}'))).toBe(
			false
		);
		expect(handler.handlePayload(new TextEncoder().encode('{"action":"input","nodeId":1}'))).toBe(
			false
		);
	});

	it('returns false when the node is no longer reachable', () => {
		const handler = createInputHandler({
			resolveNode: () => null,
			masking: createMaskingEngine(makeMasking()),
			isControlGranted: () => true
		});
		expect(handler.handlePayload(encode({ action: 'click', nodeId: 42 }))).toBe(false);
	});
});
