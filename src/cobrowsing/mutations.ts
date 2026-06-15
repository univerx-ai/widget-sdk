// MutationObserver pipeline.
//
// One `MutationObserver` watches `document.documentElement` for
// `{childList, subtree, attributes, characterData}`. Records are batched
// per animation frame into a single `MutationFrame`, masked, and emitted
// to the consumer.
//
// Masking is applied BEFORE emission so the relay (and any later
// consumer) never sees secrets. Blocked-selector ancestors elide the
// mutation entirely (no placeholder); masked nodes have their text /
// attribute values sanitized.

import type { MaskingEngine } from './masking';
import type { NodeIdAllocator, SerializedNode } from './snapshot';

export interface AddedMutation {
	parentNodeId: number;
	/** `null` when the new node was inserted at the head of the parent. */
	afterNodeId: number | null;
	node: SerializedNode | string;
}

export interface RemovedMutation {
	nodeId: number;
}

export interface AttrChangedMutation {
	nodeId: number;
	attr: string;
	/** `null` when the attribute was removed. */
	value: string | null;
}

export interface TextChangedMutation {
	nodeId: number;
	value: string;
}

export interface MutationFrame {
	added?: AddedMutation[];
	removed?: RemovedMutation[];
	attrChanged?: AttrChangedMutation[];
	textChanged?: TextChangedMutation[];
}

export interface StartObserverOptions {
	root?: Node;
	masking: MaskingEngine;
	allocator: NodeIdAllocator;
	onMutation: (frame: MutationFrame) => void;
	/**
	 * Override the schedule of the per-frame flush. Defaults to
	 * `requestAnimationFrame`. Tests inject a synchronous scheduler.
	 */
	schedule?: (flush: () => void) => void;
}

const SKIP_TAGS = new Set(['SCRIPT', 'NOSCRIPT']);
const TOMBSTONE_TAGS = new Set(['IFRAME']);

function isAncestorBlocked(node: Node, masking: MaskingEngine): boolean {
	return masking.isBlocked(node);
}

function serializeForMutation(
	node: Node,
	allocator: NodeIdAllocator,
	masking: MaskingEngine
): SerializedNode | string | null {
	if (node.nodeType === 3 /* TEXT_NODE */) {
		const value = node.nodeValue ?? '';
		return masking.sanitizeText(value, masking.isMasked(node));
	}
	if (node.nodeType !== 1 /* ELEMENT_NODE */) return null;

	const element = node as Element;
	if (SKIP_TAGS.has(element.tagName)) return null;
	if (masking.isBlocked(element)) return null;

	const nodeId = allocator.idFor(element);

	const attrs: Record<string, string> = {};
	const attrList = element.attributes;
	for (let i = 0; i < attrList.length; i++) {
		const attr = attrList.item(i);
		if (!attr) continue;
		if (attr.name.startsWith('on')) continue;
		attrs[attr.name] = masking.sanitizeAttr(element, attr.name, attr.value);
	}

	if (TOMBSTONE_TAGS.has(element.tagName)) {
		delete attrs.srcdoc;
		return {
			tag: element.tagName.toLowerCase(),
			attrs,
			children: [],
			nodeId,
			tombstone: true
		};
	}

	const children: (SerializedNode | string)[] = [];
	for (let c = element.firstChild; c; c = c.nextSibling) {
		const serialized = serializeForMutation(c, allocator, masking);
		if (serialized === null) continue;
		children.push(serialized);
	}

	return {
		tag: element.tagName.toLowerCase(),
		attrs,
		children,
		nodeId
	};
}

/**
 * Attach a MutationObserver to `root` (defaults to `document.documentElement`).
 * Returns a disposer that disconnects the observer and cancels any pending
 * animation-frame flush.
 */
export function startObservers(opts: StartObserverOptions): () => void {
	const root: Node =
		opts.root ??
		(typeof document !== 'undefined'
			? document.documentElement
			: (() => {
					throw new Error('startObservers: no document available');
				})());

	const { masking, allocator, onMutation } = opts;
	const schedule =
		opts.schedule ??
		((flush) => {
			if (typeof requestAnimationFrame !== 'undefined') {
				requestAnimationFrame(flush);
			} else {
				setTimeout(flush, 16);
			}
		});

	let pending: MutationFrame | null = null;
	let flushScheduled = false;
	let disposed = false;

	function ensurePending(): MutationFrame {
		if (!pending) pending = {};
		return pending;
	}

	function scheduleFlush() {
		if (flushScheduled || disposed) return;
		flushScheduled = true;
		schedule(() => {
			flushScheduled = false;
			if (!pending) return;
			const frame = pending;
			pending = null;
			if (!disposed) onMutation(frame);
		});
	}

	function recordAdded(parent: Node, anchor: Node | null, added: Node) {
		// Parent must have a known nodeId — if we haven't seen it (e.g. it
		// was just added in the same batch) we still allocate, since it
		// will be reachable via its own ADDED entry's serialized tree.
		const parentId = allocator.lookup(parent);
		if (parentId === null) return;

		// Anchor is the existing node the new one comes AFTER (i.e. the
		// `previousSibling`). null means "head of parent".
		let afterNodeId: number | null = null;
		if (anchor) {
			const id = allocator.lookup(anchor);
			afterNodeId = id;
		}

		const serialized = serializeForMutation(added, allocator, masking);
		if (serialized === null) return;

		const frame = ensurePending();
		(frame.added ??= []).push({
			parentNodeId: parentId,
			afterNodeId,
			node: serialized
		});
	}

	function recordRemoved(removed: Node) {
		const id = allocator.lookup(removed);
		if (id === null) return;
		const frame = ensurePending();
		(frame.removed ??= []).push({ nodeId: id });
	}

	function recordAttrChanged(target: Element, attr: string, value: string | null) {
		// Drop event handler attrs unconditionally; they have no
		// representation on the agent side.
		if (attr.startsWith('on')) return;
		const id = allocator.lookup(target);
		if (id === null) return;
		const sanitized = value === null ? null : masking.sanitizeAttr(target, attr, value);
		const frame = ensurePending();
		(frame.attrChanged ??= []).push({ nodeId: id, attr, value: sanitized });
	}

	function recordTextChanged(target: Node, value: string) {
		// Text nodes don't get an id in the snapshot JSON (they're emitted
		// as bare string children), so allocate on demand here. The agent
		// reconciles via the parent element's nodeId in CB-16.
		const id = allocator.idFor(target);
		const sanitized = masking.sanitizeText(value, masking.isMasked(target));
		const frame = ensurePending();
		(frame.textChanged ??= []).push({ nodeId: id, value: sanitized });
	}

	const observer = new MutationObserver((records) => {
		for (const record of records) {
			// Block-selector ancestor → drop the mutation entirely.
			if (isAncestorBlocked(record.target, masking)) continue;

			if (record.type === 'childList') {
				const anchor = record.previousSibling;
				record.addedNodes.forEach((added) => {
					if (isAncestorBlocked(added, masking)) return;
					recordAdded(record.target, anchor, added);
				});
				record.removedNodes.forEach((removed) => {
					recordRemoved(removed);
				});
			} else if (record.type === 'attributes') {
				const target = record.target as Element;
				const attr = record.attributeName;
				if (!attr) continue;
				const value = target.getAttribute(attr);
				recordAttrChanged(target, attr, value);
			} else if (record.type === 'characterData') {
				recordTextChanged(record.target, record.target.nodeValue ?? '');
			}
		}
		if (pending) scheduleFlush();
	});

	observer.observe(root, {
		childList: true,
		subtree: true,
		attributes: true,
		characterData: true
	});

	return () => {
		disposed = true;
		observer.disconnect();
		pending = null;
	};
}

/** Encode a `MutationFrame` as compact JSON bytes for a MUTATION payload. */
export function encodeMutationFrame(frame: MutationFrame): Uint8Array {
	return new TextEncoder().encode(JSON.stringify(frame));
}
