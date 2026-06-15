// DOM snapshot module.
//
// Walks the host page DOM into a serializable JSON tree, applies the
// masking engine, and returns a Uint8Array payload ready to be wrapped in
// a SNAPSHOT (0x01) frame by `producer.ts`. The agent's CB-16 render
// pipeline consumes the inverse of this serialization.
//
// Compression: the wire format reserves compression "inside the payload"
// (CB-05 §5; CB-03 §1). No zstd library is in the workspace lockfile
// today, so the widget snapshot ships UNCOMPRESSED JSON via the
// `compressSnapshot` shim — byte-identical to the relay-side
// `compress_payload` identity shim pinned in CB-05 §5. When a zstd JS
// codec is later added to the lockfile, only `compressSnapshot` needs to
// change; the wire envelope (the JSON itself) stays stable.
//
// Skipped tags: `<script>`, `<noscript>`. `<iframe>` is emitted as a
// tombstone with no children to preserve layout space without leaking
// cross-origin or recursive content.

import type { MaskingEngine } from './masking';

/** Recursive serialized DOM node — children may be strings (text runs). */
export interface SerializedNode {
	tag: string;
	attrs: Record<string, string>;
	children: (SerializedNode | string)[];
	nodeId: number;
	/** True when emitted as a placeholder (iframes; CORS-blocked stylesheets). */
	tombstone?: true;
}

export interface SnapshotPayload {
	version: 1;
	root: SerializedNode;
	viewport: { width: number; height: number; dpr: number };
}

const SKIP_TAGS = new Set(['SCRIPT', 'NOSCRIPT']);
const TOMBSTONE_TAGS = new Set(['IFRAME']);

/** Maps live DOM nodes to a stable per-session integer id. */
export class NodeIdAllocator {
	private next = 1;
	private readonly map: WeakMap<Node, number> = new WeakMap();
	// Reverse lookup for INPUT-frame handlers (CB-14). WeakRef so a
	// removed DOM node can still be GC'd; the agent will rebuild ids
	// after reconnect.
	private readonly reverse: Map<number, WeakRef<Node>> = new Map();

	idFor(node: Node): number {
		const existing = this.map.get(node);
		if (existing !== undefined) return existing;
		const id = this.next++;
		this.map.set(node, id);
		this.reverse.set(id, new WeakRef(node));
		return id;
	}

	/** Returns the assigned id for `node`, or `null` if never seen. */
	lookup(node: Node): number | null {
		return this.map.get(node) ?? null;
	}

	/** Reverse lookup — returns the live node for `id`, or `null` if
	 *  unknown / collected. */
	nodeFor(id: number): Node | null {
		const ref = this.reverse.get(id);
		if (!ref) return null;
		const node = ref.deref();
		if (!node) {
			this.reverse.delete(id);
			return null;
		}
		return node;
	}
}

function serializeAttrs(element: Element, masking: MaskingEngine): Record<string, string> {
	const out: Record<string, string> = {};
	const attrs = element.attributes;
	for (let i = 0; i < attrs.length; i++) {
		const attr = attrs.item(i);
		if (!attr) continue;
		// Strip event handler attributes — they would never run in the
		// agent's sandboxed render iframe, and they leak script source.
		if (attr.name.startsWith('on')) continue;
		out[attr.name] = masking.sanitizeAttr(element, attr.name, attr.value);
	}
	return out;
}

function inlineStyle(element: HTMLStyleElement): string {
	// `<style>` text content already lives in the DOM as a child text node;
	// surfaces unchanged.
	return element.textContent ?? '';
}

function inlineLinkStylesheet(element: HTMLLinkElement): SerializedNode | null {
	// Try to read the cssRules of the linked stylesheet. If the browser
	// blocks us (cross-origin without CORS), emit a tombstone <link>.
	try {
		const sheet = element.sheet as CSSStyleSheet | null;
		if (!sheet) return null;
		const rules = sheet.cssRules;
		if (!rules) return null;
		const css = Array.from(rules)
			.map((rule) => rule.cssText)
			.join('\n');
		return {
			tag: 'style',
			attrs: {},
			children: [css],
			nodeId: 0
		};
	} catch {
		return null;
	}
}

function serializeNode(
	node: Node,
	allocator: NodeIdAllocator,
	masking: MaskingEngine
): SerializedNode | string | null {
	// Text node — sanitize, then return the string child. Masked nodes
	// get full-run replacement; non-masked text still passes through the
	// auto-detect pass (credit card / SSN / email / phone) per CB-15.
	if (node.nodeType === 3 /* TEXT_NODE */) {
		const value = node.nodeValue ?? '';
		return masking.sanitizeText(value, masking.isMasked(node));
	}

	if (node.nodeType !== 1 /* ELEMENT_NODE */) {
		// Comments, processing instructions, etc.
		return null;
	}

	const element = node as Element;
	const tagName = element.tagName;

	if (SKIP_TAGS.has(tagName)) return null;
	if (masking.isBlocked(element)) return null;

	const nodeId = allocator.idFor(element);

	if (TOMBSTONE_TAGS.has(tagName)) {
		// `srcdoc` carries the iframe's inline HTML — drop it so the
		// tombstone never leaks cross-document content.
		const attrs = serializeAttrs(element, masking);
		delete attrs.srcdoc;
		return {
			tag: tagName.toLowerCase(),
			attrs,
			children: [],
			nodeId,
			tombstone: true
		};
	}

	// <link rel="stylesheet"> — inline CSS, or tombstone on CORS failure.
	if (
		tagName === 'LINK' &&
		(element.getAttribute('rel') ?? '').toLowerCase().includes('stylesheet')
	) {
		const inlined = inlineLinkStylesheet(element as HTMLLinkElement);
		if (inlined) {
			inlined.nodeId = nodeId;
			return inlined;
		}
		return {
			tag: 'link',
			attrs: serializeAttrs(element, masking),
			children: [],
			nodeId,
			tombstone: true
		};
	}

	// <style> — capture its text content verbatim.
	if (tagName === 'STYLE') {
		const text = inlineStyle(element as HTMLStyleElement);
		return {
			tag: 'style',
			attrs: serializeAttrs(element, masking),
			children: text ? [text] : [],
			nodeId
		};
	}

	const children: (SerializedNode | string)[] = [];
	for (let child = element.firstChild; child; child = child.nextSibling) {
		const serialized = serializeNode(child, allocator, masking);
		if (serialized === null) continue;
		children.push(serialized);
	}

	return {
		tag: tagName.toLowerCase(),
		attrs: serializeAttrs(element, masking),
		children,
		nodeId
	};
}

/**
 * Identity compression shim. CB-05 §5 pins the relay's matching
 * `compress_payload` as identity until a zstd codec is added to the
 * workspace lockfile (no `fzstd` / `wasm-zstd` present today). Replace
 * here when a codec lands; the surrounding JSON envelope stays stable.
 */
export function compressSnapshot(jsonBytes: Uint8Array): Uint8Array {
	return jsonBytes;
}

export interface BuildSnapshotOptions {
	root?: Element;
	masking: MaskingEngine;
	allocator: NodeIdAllocator;
	view?: { innerWidth: number; innerHeight: number; devicePixelRatio: number };
}

/**
 * Build a SNAPSHOT frame payload from the current DOM.
 *
 * Returns the JSON-encoded snapshot wrapped through `compressSnapshot`
 * (identity today; see module docstring).
 */
export function buildSnapshot(opts: BuildSnapshotOptions): Uint8Array {
	const root = opts.root ?? (typeof document !== 'undefined' ? document.documentElement : null);
	if (!root) {
		throw new Error('buildSnapshot: no root element available');
	}

	const serialized = serializeNode(root, opts.allocator, opts.masking);
	if (!serialized || typeof serialized === 'string') {
		throw new Error('buildSnapshot: root element produced no serializable output');
	}

	const view =
		opts.view ??
		(typeof window !== 'undefined'
			? {
					innerWidth: window.innerWidth,
					innerHeight: window.innerHeight,
					devicePixelRatio: window.devicePixelRatio
				}
			: { innerWidth: 0, innerHeight: 0, devicePixelRatio: 1 });

	const payload: SnapshotPayload = {
		version: 1,
		root: serialized,
		viewport: {
			width: view.innerWidth,
			height: view.innerHeight,
			dpr: view.devicePixelRatio
		}
	};

	const json = new TextEncoder().encode(JSON.stringify(payload));
	return compressSnapshot(json);
}
