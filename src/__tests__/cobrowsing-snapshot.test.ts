import { describe, it, expect } from 'vitest';
import { buildSnapshot, NodeIdAllocator, type SerializedNode } from '../cobrowsing/snapshot';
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

function parseSnapshot(bytes: Uint8Array): {
	version: number;
	root: SerializedNode;
	viewport: { width: number; height: number; dpr: number };
} {
	return JSON.parse(new TextDecoder().decode(bytes));
}

function makeRoot(html: string): Element {
	const root = document.createElement('div');
	root.innerHTML = html;
	return root;
}

describe('buildSnapshot', () => {
	it('produces a deterministic JSON tree for a small DOM', () => {
		const root = makeRoot('<section id="s1" class="card"><h1>Hello</h1><p>world</p></section>');
		const allocator = new NodeIdAllocator();
		const masking = createMaskingEngine(emptyMasking());

		const bytes = buildSnapshot({ root, allocator, masking });
		const payload = parseSnapshot(bytes);

		expect(payload.version).toBe(1);
		expect(payload.root.tag).toBe('div');
		expect(payload.root.children).toHaveLength(1);

		const section = payload.root.children[0] as SerializedNode;
		expect(section.tag).toBe('section');
		expect(section.attrs.id).toBe('s1');
		expect(section.attrs.class).toBe('card');
		expect(section.children).toHaveLength(2);

		const h1 = section.children[0] as SerializedNode;
		expect(h1.tag).toBe('h1');
		expect(h1.children).toEqual(['Hello']);

		const p = section.children[1] as SerializedNode;
		expect(p.children).toEqual(['world']);

		// nodeIds are stable across the tree.
		const ids = new Set<number>([payload.root.nodeId, section.nodeId, h1.nodeId, p.nodeId]);
		expect(ids.size).toBe(4);

		// Re-running with the same allocator + same nodes reuses the ids.
		const bytes2 = buildSnapshot({ root, allocator, masking });
		const payload2 = parseSnapshot(bytes2);
		expect(payload2.root.nodeId).toBe(payload.root.nodeId);
	});

	it('skips <script> and <noscript> tags entirely', () => {
		const root = makeRoot(
			'<div><script>alert(1)</script><p>kept</p><noscript>fallback</noscript></div>'
		);
		const allocator = new NodeIdAllocator();
		const masking = createMaskingEngine(emptyMasking());

		const bytes = buildSnapshot({ root, allocator, masking });
		const payload = parseSnapshot(bytes);

		const json = new TextDecoder().decode(bytes);
		expect(json).not.toContain('script');
		expect(json).not.toContain('noscript');
		expect(json).not.toContain('alert');
		expect(json).not.toContain('fallback');

		const inner = payload.root.children[0] as SerializedNode;
		expect(inner.children).toHaveLength(1);
		expect((inner.children[0] as SerializedNode).tag).toBe('p');
	});

	it('emits iframes as tombstones with no children', () => {
		const root = makeRoot('<div><iframe src="https://example.com/embed">fallback</iframe></div>');
		const allocator = new NodeIdAllocator();
		const masking = createMaskingEngine(emptyMasking());

		const bytes = buildSnapshot({ root, allocator, masking });
		const payload = parseSnapshot(bytes);
		const inner = payload.root.children[0] as SerializedNode;
		const iframe = inner.children[0] as SerializedNode;

		expect(iframe.tag).toBe('iframe');
		expect(iframe.tombstone).toBe(true);
		expect(iframe.children).toEqual([]);
		expect(iframe.attrs.src).toBe('https://example.com/embed');
		// No recursive content from inside the iframe element appears.
		const json = new TextDecoder().decode(bytes);
		expect(json).not.toContain('fallback');
	});

	it('renders masked text inputs as • placeholders preserving length', () => {
		const root = document.createElement('div');
		const input = document.createElement('input');
		input.type = 'text';
		input.setAttribute('value', 'secret123');
		input.className = 'sensitive';
		root.appendChild(input);

		const allocator = new NodeIdAllocator();
		const masking = createMaskingEngine({
			mask_selectors: ['.sensitive'],
			block_selectors: [],
			auto_detect_credit_cards: false,
			auto_detect_ssn: false,
			auto_detect_email: false,
			auto_detect_phone: false
		});

		const bytes = buildSnapshot({ root, allocator, masking });
		const payload = parseSnapshot(bytes);
		const inputNode = payload.root.children[0] as SerializedNode;

		expect(inputNode.tag).toBe('input');
		expect(inputNode.attrs.value).toBe('•••••••••');
		const json = new TextDecoder().decode(bytes);
		expect(json).not.toContain('secret123');
	});

	it('treats <input type=password> as masked even without an explicit selector', () => {
		const root = document.createElement('div');
		const input = document.createElement('input');
		input.type = 'password';
		input.setAttribute('value', 'hunter2');
		root.appendChild(input);

		const allocator = new NodeIdAllocator();
		const masking = createMaskingEngine(emptyMasking());

		const bytes = buildSnapshot({ root, allocator, masking });
		const inputNode = parseSnapshot(bytes).root.children[0] as SerializedNode;
		expect(inputNode.attrs.value).toBe('•••••••');
		expect(new TextDecoder().decode(bytes)).not.toContain('hunter2');
	});

	it('elides block-selector nodes entirely (no tombstone)', () => {
		const root = makeRoot(
			'<div><p>visible</p><section data-secret>private</section><p>also visible</p></div>'
		);
		const allocator = new NodeIdAllocator();
		const masking = createMaskingEngine({
			mask_selectors: [],
			block_selectors: ['[data-secret]'],
			auto_detect_credit_cards: false,
			auto_detect_ssn: false,
			auto_detect_email: false,
			auto_detect_phone: false
		});

		const bytes = buildSnapshot({ root, allocator, masking });
		const payload = parseSnapshot(bytes);
		const inner = payload.root.children[0] as SerializedNode;

		expect(inner.children).toHaveLength(2);
		const json = new TextDecoder().decode(bytes);
		expect(json).not.toContain('private');
		expect(json).not.toContain('data-secret');
	});

	it('strips event-handler attributes', () => {
		const root = makeRoot('<div><button onclick="steal()" data-id="ok">go</button></div>');
		const allocator = new NodeIdAllocator();
		const masking = createMaskingEngine(emptyMasking());

		const bytes = buildSnapshot({ root, allocator, masking });
		const payload = parseSnapshot(bytes);
		const button = (payload.root.children[0] as SerializedNode).children[0] as SerializedNode;
		expect(button.attrs.onclick).toBeUndefined();
		expect(button.attrs['data-id']).toBe('ok');
		expect(new TextDecoder().decode(bytes)).not.toContain('steal()');
	});
});
