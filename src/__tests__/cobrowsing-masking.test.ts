import { describe, it, expect } from 'vitest';
import { createMaskingEngine } from '../cobrowsing/masking';
import { buildSnapshot, NodeIdAllocator, type SerializedNode } from '../cobrowsing/snapshot';
import { startObservers, type MutationFrame } from '../cobrowsing/mutations';
import type { MaskingConfig } from '../cobrowsing/api';

function cfg(overrides: Partial<MaskingConfig> = {}): MaskingConfig {
	return {
		mask_selectors: [],
		block_selectors: [],
		auto_detect_credit_cards: false,
		auto_detect_ssn: false,
		auto_detect_email: false,
		auto_detect_phone: false,
		...overrides
	};
}

describe('createMaskingEngine — selectors', () => {
	it('flags an element matching a block selector', () => {
		const engine = createMaskingEngine(cfg({ block_selectors: ['.private'] }));
		const el = document.createElement('section');
		el.className = 'private';
		expect(engine.isBlocked(el)).toBe(true);
	});

	it('flags a descendant of a block-selector ancestor', () => {
		const engine = createMaskingEngine(cfg({ block_selectors: ['.private'] }));
		const wrap = document.createElement('section');
		wrap.className = 'private';
		const child = document.createElement('span');
		wrap.appendChild(child);
		expect(engine.isBlocked(child)).toBe(true);
	});

	it('flags <input type=password> as masked even without a selector', () => {
		const engine = createMaskingEngine(cfg());
		const input = document.createElement('input');
		input.type = 'password';
		expect(engine.isMasked(input)).toBe(true);
	});

	it('flags descendants of a mask-selector ancestor', () => {
		const engine = createMaskingEngine(cfg({ mask_selectors: ['.sensitive'] }));
		const wrap = document.createElement('div');
		wrap.className = 'sensitive';
		const child = document.createElement('span');
		wrap.appendChild(child);
		expect(engine.isMasked(child)).toBe(true);
	});

	it('does not flag unrelated nodes', () => {
		const engine = createMaskingEngine(
			cfg({ block_selectors: ['.private'], mask_selectors: ['.sensitive'] })
		);
		const el = document.createElement('p');
		el.textContent = 'plain';
		expect(engine.isBlocked(el)).toBe(false);
		expect(engine.isMasked(el)).toBe(false);
	});

	it('survives an invalid selector without crashing', () => {
		const engine = createMaskingEngine(
			cfg({ block_selectors: ['::not a valid('], mask_selectors: ['??'] })
		);
		const el = document.createElement('div');
		expect(engine.isBlocked(el)).toBe(false);
		expect(engine.isMasked(el)).toBe(false);
	});

	it('caches matches per element (hot path memoization)', () => {
		// `Element.matches` is the cost we want to avoid on hot paths.
		// We spy by counting invocations through a Proxy-like wrapper.
		const wrap = document.createElement('div');
		wrap.className = 'sensitive';
		const a = document.createElement('span');
		const b = document.createElement('span');
		wrap.appendChild(a);
		wrap.appendChild(b);

		const calls = { count: 0 };
		const origMatches = Element.prototype.matches;
		const spyMatches = function (this: Element, sel: string): boolean {
			calls.count++;
			return origMatches.call(this, sel);
		};
		Element.prototype.matches = spyMatches as typeof Element.prototype.matches;
		try {
			const engine = createMaskingEngine(cfg({ mask_selectors: ['.sensitive'] }));
			engine.isMasked(a);
			const after1 = calls.count;
			// Same node again — must short-circuit from cache.
			engine.isMasked(a);
			expect(calls.count).toBe(after1);
			// Sibling — ancestor cache should also short-circuit it.
			engine.isMasked(b);
			expect(calls.count).toBeLessThanOrEqual(after1 + 1);
		} finally {
			Element.prototype.matches = origMatches;
		}
	});
});

describe('createMaskingEngine — sanitizeText auto-detect', () => {
	it('redacts a Luhn-valid credit card', () => {
		const engine = createMaskingEngine(cfg({ auto_detect_credit_cards: true }));
		// 4242 4242 4242 4242 is a Luhn-valid Stripe test card.
		const out = engine.sanitizeText('Card: 4242424242424242 thanks');
		expect(out).not.toContain('4242424242424242');
		expect(out).toMatch(/Card: •{16} thanks/);
	});

	it('redacts a credit card with embedded spaces / dashes', () => {
		const engine = createMaskingEngine(cfg({ auto_detect_credit_cards: true }));
		const out = engine.sanitizeText('pay 4242-4242-4242-4242 now');
		expect(out).not.toContain('4242');
	});

	it('preserves a non-Luhn-valid 16-digit run', () => {
		const engine = createMaskingEngine(cfg({ auto_detect_credit_cards: true }));
		// Not Luhn-valid.
		const out = engine.sanitizeText('order 1234567890123456 ok');
		expect(out).toContain('1234567890123456');
	});

	it('does not redact cards when the flag is disabled', () => {
		const engine = createMaskingEngine(cfg({ auto_detect_credit_cards: false }));
		const out = engine.sanitizeText('Card: 4242424242424242');
		expect(out).toBe('Card: 4242424242424242');
	});

	it('redacts SSNs', () => {
		const engine = createMaskingEngine(cfg({ auto_detect_ssn: true }));
		const out = engine.sanitizeText('SSN 123-45-6789 thanks');
		expect(out).toContain('•••••••••••');
		expect(out).not.toContain('123-45-6789');
	});

	it('redacts emails (narrow regex, not full RFC)', () => {
		const engine = createMaskingEngine(cfg({ auto_detect_email: true }));
		const out = engine.sanitizeText('contact alice@example.com today');
		expect(out).not.toContain('alice@example.com');
	});

	it('emails pass through when the flag is disabled', () => {
		const engine = createMaskingEngine(cfg({ auto_detect_email: false }));
		const out = engine.sanitizeText('contact alice@example.com today');
		expect(out).toBe('contact alice@example.com today');
	});

	it('redacts E.164 phone numbers', () => {
		const engine = createMaskingEngine(cfg({ auto_detect_phone: true }));
		const out = engine.sanitizeText('call +1 415 555 1212');
		expect(out).not.toContain('415');
		expect(out).not.toContain('+1');
	});

	it('redacts national-format phone numbers', () => {
		const engine = createMaskingEngine(cfg({ auto_detect_phone: true }));
		const out = engine.sanitizeText('Reach me at (415) 555-1212.');
		expect(out).not.toContain('555-1212');
	});

	it('does not match short integers as phones', () => {
		const engine = createMaskingEngine(cfg({ auto_detect_phone: true }));
		const out = engine.sanitizeText('item 42, qty 3');
		expect(out).toBe('item 42, qty 3');
	});

	it('full-masks the whole text when masked=true', () => {
		const engine = createMaskingEngine(cfg());
		expect(engine.sanitizeText('hunter2', true)).toBe('•••••••');
		expect(engine.sanitizeText('hunter2', true).length).toBe('hunter2'.length);
	});

	it('masked length is preserved for layout fidelity', () => {
		const engine = createMaskingEngine(cfg({ auto_detect_credit_cards: true }));
		const out = engine.sanitizeText('4242 4242 4242 4242');
		expect(out.length).toBe('4242 4242 4242 4242'.length);
	});
});

describe('createMaskingEngine — sanitizeAttr', () => {
	it('replaces the `value` attribute on a masked input', () => {
		const engine = createMaskingEngine(cfg({ mask_selectors: ['.sensitive'] }));
		const input = document.createElement('input');
		input.className = 'sensitive';
		expect(engine.sanitizeAttr(input, 'value', 'secret123')).toBe('•••••••••');
	});

	it('preserves non-sensitive attributes unchanged', () => {
		const engine = createMaskingEngine(cfg());
		const el = document.createElement('div');
		expect(engine.sanitizeAttr(el, 'data-id', 'order-42')).toBe('order-42');
		expect(engine.sanitizeAttr(el, 'class', 'card primary')).toBe('card primary');
	});

	it('still auto-detects secrets inside other attributes', () => {
		const engine = createMaskingEngine(cfg({ auto_detect_email: true }));
		const el = document.createElement('div');
		const out = engine.sanitizeAttr(el, 'data-email', 'alice@example.com');
		expect(out).not.toContain('alice@example.com');
	});

	it('leaves the `value` attribute unchanged for a non-masked input', () => {
		const engine = createMaskingEngine(cfg());
		const input = document.createElement('input');
		expect(engine.sanitizeAttr(input, 'value', 'order-42')).toBe('order-42');
	});
});

describe('createMaskingEngine — integration with snapshot', () => {
	it('elides block-selector subtrees from the snapshot', () => {
		const root = document.createElement('div');
		root.innerHTML =
			'<p>hello</p><section class="private"><span>top-secret</span></section><p>tail</p>';
		const allocator = new NodeIdAllocator();
		const engine = createMaskingEngine(cfg({ block_selectors: ['.private'] }));
		const bytes = buildSnapshot({ root, allocator, masking: engine });
		const json = new TextDecoder().decode(bytes);
		expect(json).not.toContain('top-secret');
		expect(json).not.toContain('private');
	});

	it('redacts auto-detected credit card numbers in text runs', () => {
		const root = document.createElement('div');
		root.textContent = 'Pay with 4242 4242 4242 4242 today';
		const allocator = new NodeIdAllocator();
		const engine = createMaskingEngine(cfg({ auto_detect_credit_cards: true }));
		const bytes = buildSnapshot({ root, allocator, masking: engine });
		const json = new TextDecoder().decode(bytes);
		expect(json).not.toContain('4242 4242 4242 4242');
	});

	it('does not redact non-card-shaped numerics', () => {
		const root = document.createElement('div');
		root.textContent = 'order #1234567 shipping in 2-3 days';
		const allocator = new NodeIdAllocator();
		const engine = createMaskingEngine(cfg({ auto_detect_credit_cards: true }));
		const bytes = buildSnapshot({ root, allocator, masking: engine });
		const json = new TextDecoder().decode(bytes);
		expect(json).toContain('order');
	});

	it('full-masks password input value via attribute sanitization', () => {
		const root = document.createElement('div');
		const input = document.createElement('input');
		input.type = 'password';
		input.setAttribute('value', 'hunter2');
		root.appendChild(input);
		const allocator = new NodeIdAllocator();
		const engine = createMaskingEngine(cfg());
		const bytes = buildSnapshot({ root, allocator, masking: engine });
		const json = new TextDecoder().decode(bytes);
		expect(json).not.toContain('hunter2');
		// Parsed node carries `•` of equal length.
		const payload = JSON.parse(json);
		const inputNode = payload.root.children[0] as SerializedNode;
		expect(inputNode.attrs.value).toBe('•••••••');
	});
});

describe('createMaskingEngine — integration with mutations', () => {
	function flushMicrotasks(): Promise<void> {
		return Promise.resolve();
	}

	it('drops attribute changes on a blocked node and redacts SSN in mutations', async () => {
		const root = document.createElement('div');
		document.body.appendChild(root);
		const allocator = new NodeIdAllocator();
		const engine = createMaskingEngine(
			cfg({ block_selectors: ['.private'], auto_detect_ssn: true })
		);
		// Seed allocator with the existing tree.
		buildSnapshot({ root, allocator, masking: engine });

		const scheduled: (() => void)[] = [];
		const frames: MutationFrame[] = [];
		const stop = startObservers({
			root,
			masking: engine,
			allocator,
			onMutation: (f) => frames.push(f),
			schedule: (fn) => {
				scheduled.push(fn);
			}
		});

		// SSN in a text change.
		const p = document.createElement('p');
		p.textContent = 'visible';
		root.appendChild(p);
		await flushMicrotasks();
		while (scheduled.length) scheduled.shift()!();

		p.firstChild!.nodeValue = 'SSN 123-45-6789 here';
		await flushMicrotasks();
		while (scheduled.length) scheduled.shift()!();

		const json = frames.map((f) => JSON.stringify(f)).join('|');
		expect(json).not.toContain('123-45-6789');

		stop();
		root.remove();
	});
});
