// Masking engine — producer-boundary sanitization for cobrowsing frames.
//
// Per CB-03 §10, the relay does NOT re-mask. Anything that leaves this
// widget must already be sanitized: no downstream component (relay,
// agent, recording, replay) is allowed to see secrets.
//
// The engine has two orthogonal halves:
//
//   1. Selector matching. `block_selectors` / `mask_selectors` are CSS
//      selectors evaluated against each node's ancestor chain. Results
//      are cached in `WeakMap<Element, ...>` so the hot snapshot /
//      mutation paths only pay the `Element.matches` cost once per node.
//      `<input type="password">` is always-on masked, independent of
//      selector configuration. Block beats mask.
//
//   2. Auto-detect patterns. Four flags toggle pattern-based redaction
//      of text runs and (when masked) attribute values:
//        - credit cards: Luhn-valid digit runs of length 13–19
//        - SSN:          `\b\d{3}-\d{2}-\d{4}\b`
//        - email:        `[\w.+-]+@[\w-]+\.[\w-.]+`  (intentionally narrow)
//        - phone:        E.164 + common national formats (focused regex;
//                        no libphonenumber-js — not in workspace lockfile)
//      Matches are replaced with `•` of equal byte length so the agent's
//      layout doesn't reflow.
//
// Block-matched nodes are elided entirely (caller drops them) — masked
// nodes are kept, with text and value sanitized.

import type { MaskingConfig } from './api';

export interface MaskingEngine {
	/** True if the node or any ancestor matches a block selector. */
	isBlocked(node: Node): boolean;
	/** True if the node or any ancestor matches a mask selector, or the
	 *  node is a password input. */
	isMasked(node: Node): boolean;
	/** Sanitize a text run for emission. Length is preserved.
	 *
	 *  When `masked === true` the entire run is replaced with `•`.
	 *  Otherwise only auto-detected secret substrings (credit cards / SSN
	 *  / email / phone, gated by config) are replaced.
	 */
	sanitizeText(text: string, masked?: boolean): string;
	/** Sanitize an attribute value. The `value` attribute on a masked
	 *  input is fully replaced; other attributes still get the
	 *  auto-detect pass so a `data-card="4111…"` never leaks. */
	sanitizeAttr(node: Element, name: string, value: string): string;
}

// ---------- selector matching ----------

function ancestorElement(node: Node | null): Element | null {
	let cur: Node | null = node;
	while (cur && cur.nodeType !== 1 /* ELEMENT_NODE */) {
		cur = cur.parentNode;
	}
	return cur as Element | null;
}

function matchesAny(element: Element, selectors: string[]): boolean {
	for (const selector of selectors) {
		try {
			if (element.matches(selector)) return true;
		} catch {
			// Invalid selector — ignore to stay defensive at the boundary.
		}
	}
	return false;
}

// ---------- auto-detect patterns ----------

// SSN: three-two-four digit groups. `\b` boundary keeps phone numbers
// like `555-12-3456` from matching incorrectly — note the middle group
// is exactly two digits.
const SSN_RE = /\b\d{3}-\d{2}-\d{4}\b/g;

// Email: deliberately narrow (CB-15 spec — do NOT use the full RFC).
// Matches `local@host.tld` with the usual ASCII set.
const EMAIL_RE = /[A-Za-z0-9._+-]+@[A-Za-z0-9-]+\.[A-Za-z0-9.-]+/g;

// Phone: E.164 + common national groupings. Matches things like:
//   +14155551212, +1 415 555 1212, (415) 555-1212, 415-555-1212,
//   +49 30 1234567, 030 12345678
// Avoids matching short integers by requiring at least 7 digit characters
// across the whole match (enforced post-hoc — see `redactPhones`).
const PHONE_RE = /(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{1,4}\)[\s.-]?)?\d{1,4}(?:[\s.-]?\d{1,4}){1,4}/g;

// Credit card: digit runs (possibly with internal spaces/dashes), 13–19
// digits when normalized. Luhn check is applied post-match.
const CARD_RE = /\b(?:\d[ -]*?){13,19}\b/g;

function luhnValid(digits: string): boolean {
	let sum = 0;
	let alt = false;
	for (let i = digits.length - 1; i >= 0; i--) {
		let n = digits.charCodeAt(i) - 48; // '0' = 48
		if (n < 0 || n > 9) return false;
		if (alt) {
			n *= 2;
			if (n > 9) n -= 9;
		}
		sum += n;
		alt = !alt;
	}
	return sum > 0 && sum % 10 === 0;
}

function mask(length: number): string {
	return '•'.repeat(length);
}

function redactCards(text: string): string {
	return text.replace(CARD_RE, (match) => {
		const digits = match.replace(/[^0-9]/g, '');
		if (digits.length < 13 || digits.length > 19) return match;
		if (!luhnValid(digits)) return match;
		return mask(match.length);
	});
}

function redactSsn(text: string): string {
	return text.replace(SSN_RE, (match) => mask(match.length));
}

function redactEmails(text: string): string {
	return text.replace(EMAIL_RE, (match) => mask(match.length));
}

function redactPhones(text: string): string {
	return text.replace(PHONE_RE, (match) => {
		const digits = match.replace(/[^0-9]/g, '');
		// Require at least 7 digits — filters out bare integers like
		// `123` or short codes. E.164 is 8–15 digits including country.
		if (digits.length < 7 || digits.length > 15) return match;
		// Require either a leading `+` or punctuation/group structure;
		// stops e.g. an account number like `1234567890` (all-numeric,
		// no separators) from being treated as a phone.
		if (!/[+()\s.-]/.test(match)) return match;
		return mask(match.length);
	});
}

interface AutoDetectFlags {
	cards: boolean;
	ssn: boolean;
	email: boolean;
	phone: boolean;
}

function applyAutoDetect(text: string, flags: AutoDetectFlags): string {
	let out = text;
	// Order matters slightly: cards before phones (the phone regex is
	// the broadest), SSN before phones (XXX-XX-XXXX matches both), email
	// last (regex is well-anchored on `@`).
	if (flags.cards) out = redactCards(out);
	if (flags.ssn) out = redactSsn(out);
	if (flags.phone) out = redactPhones(out);
	if (flags.email) out = redactEmails(out);
	return out;
}

// ---------- engine factory ----------

/** Build a masking engine from a `MaskingConfig`. */
export function createMaskingEngine(config: MaskingConfig): MaskingEngine {
	const blockSelectors = config.block_selectors ?? [];
	const maskSelectors = config.mask_selectors ?? [];

	const flags: AutoDetectFlags = {
		cards: config.auto_detect_credit_cards,
		ssn: config.auto_detect_ssn,
		email: config.auto_detect_email,
		phone: config.auto_detect_phone
	};

	// Per-element selector caches. Hot path in snapshot + mutation
	// pipelines re-checks the same elements repeatedly (every text node
	// walks up to find its ancestor element); the cache makes selector
	// matching O(depth) instead of O(depth × N_selectors) per call.
	const blockCache: WeakMap<Element, boolean> = new WeakMap();
	const maskCache: WeakMap<Element, boolean> = new WeakMap();

	function elementBlocked(element: Element): boolean {
		const cached = blockCache.get(element);
		if (cached !== undefined) return cached;
		const walked: Element[] = [];
		let result = false;
		let cur: Element | null = element;
		while (cur) {
			const seen = blockCache.get(cur);
			if (seen !== undefined) {
				result = seen;
				break;
			}
			walked.push(cur);
			if (matchesAny(cur, blockSelectors)) {
				result = true;
				break;
			}
			cur = cur.parentElement;
		}
		// Cache every ancestor we walked through — once a sibling asks,
		// it walks straight into the shared ancestor's cache entry.
		for (const node of walked) blockCache.set(node, result);
		return result;
	}

	function isPasswordInput(element: Element): boolean {
		if (element.tagName !== 'INPUT') return false;
		return (element as HTMLInputElement).type === 'password';
	}

	function elementMasked(element: Element): boolean {
		const cached = maskCache.get(element);
		if (cached !== undefined) return cached;
		const walked: Element[] = [];
		let result = false;
		let cur: Element | null = element;
		while (cur) {
			const seen = maskCache.get(cur);
			if (seen !== undefined) {
				result = seen;
				break;
			}
			walked.push(cur);
			if (isPasswordInput(cur)) {
				result = true;
				break;
			}
			if (matchesAny(cur, maskSelectors)) {
				result = true;
				break;
			}
			cur = cur.parentElement;
		}
		for (const node of walked) maskCache.set(node, result);
		return result;
	}

	return {
		isBlocked(node: Node): boolean {
			const el = ancestorElement(node);
			if (!el) return false;
			return elementBlocked(el);
		},
		isMasked(node: Node): boolean {
			const el = ancestorElement(node);
			if (!el) return false;
			return elementMasked(el);
		},
		sanitizeText(text: string, masked?: boolean): string {
			if (masked) return mask(text.length);
			return applyAutoDetect(text, flags);
		},
		sanitizeAttr(node: Element, name: string, value: string): string {
			// Full replacement for the user-input value on a masked field.
			if (name === 'value' && elementMasked(node)) {
				return mask(value.length);
			}
			// Other attributes still get the auto-detect pass so e.g.
			// a `data-email` payload doesn't slip through.
			return applyAutoDetect(value, flags);
		}
	};
}
