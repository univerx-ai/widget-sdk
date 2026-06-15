// Inbound INPUT frame handler.
//
// When the agent holds control, it sends INPUT frames carrying a node id
// + action descriptor. The widget translates the payload back into a real
// DOM event on the host page.
//
// Safety rails:
//   - actions are dropped when control is not granted to the agent
//   - actions targeting nodes inside `<iframe>` ancestors are dropped
//     (covers sandboxed iframes; over-rejects same-origin iframes too,
//     which is the safe direction)
//   - actions on nodes the masking engine considers blocked or masked
//     are dropped — secrets in, secrets out (the relay is not allowed
//     to write into a masked field)
//
// Payload shape (JSON):
//   { action: 'click',   nodeId: <int> }
//   { action: 'focus',   nodeId: <int> }
//   { action: 'input',   nodeId: <int>, value: <string> }
//   { action: 'keydown', nodeId: <int>, key: <string> }

import type { MaskingEngine } from '../masking';

export type InputAction =
	| { action: 'click'; nodeId: number }
	| { action: 'focus'; nodeId: number }
	| { action: 'input'; nodeId: number; value: string }
	| { action: 'keydown'; nodeId: number; key: string };

export interface InputHandlerOptions {
	/** Reverse-lookup a node id → live DOM node (e.g. `allocator.nodeFor`). */
	resolveNode: (nodeId: number) => Node | null;
	masking: MaskingEngine;
	/** Returns true when the agent holds control over the host page. */
	isControlGranted: () => boolean;
}

export interface InputHandlerHandle {
	/** Apply a JSON-encoded INPUT payload to the host DOM. Returns true
	 *  iff an action was dispatched. */
	handlePayload(payload: Uint8Array): boolean;
}

function isInsideIframe(node: Node): boolean {
	let cur: Node | null = node;
	while (cur) {
		if (cur.nodeType === 1 /* ELEMENT_NODE */ && (cur as Element).tagName === 'IFRAME') {
			return true;
		}
		cur = cur.parentNode;
	}
	return false;
}

function parseAction(payload: Uint8Array): InputAction | null {
	let parsed: unknown;
	try {
		parsed = JSON.parse(new TextDecoder().decode(payload));
	} catch {
		return null;
	}
	if (typeof parsed !== 'object' || parsed === null) return null;
	const obj = parsed as Record<string, unknown>;
	const action = obj.action;
	const nodeId = obj.nodeId;
	if (typeof nodeId !== 'number' || !Number.isInteger(nodeId)) return null;
	switch (action) {
		case 'click':
		case 'focus':
			return { action, nodeId };
		case 'input': {
			const value = obj.value;
			if (typeof value !== 'string') return null;
			return { action, nodeId, value };
		}
		case 'keydown': {
			const key = obj.key;
			if (typeof key !== 'string') return null;
			return { action, nodeId, key };
		}
		default:
			return null;
	}
}

export function createInputHandler(opts: InputHandlerOptions): InputHandlerHandle {
	return {
		handlePayload(payload: Uint8Array): boolean {
			if (!opts.isControlGranted()) return false;

			const action = parseAction(payload);
			if (!action) return false;

			const node = opts.resolveNode(action.nodeId);
			if (!node) return false;

			if (isInsideIframe(node)) return false;
			if (opts.masking.isBlocked(node)) return false;
			if (opts.masking.isMasked(node)) return false;

			switch (action.action) {
				case 'click': {
					if (node.nodeType !== 1) return false;
					(node as Element).dispatchEvent(
						new MouseEvent('click', { bubbles: true, cancelable: true })
					);
					return true;
				}
				case 'focus': {
					if (node.nodeType !== 1) return false;
					const el = node as HTMLElement;
					if (typeof el.focus === 'function') el.focus();
					el.dispatchEvent(new FocusEvent('focus', { bubbles: false }));
					return true;
				}
				case 'input': {
					if (node.nodeType !== 1) return false;
					const el = node as HTMLInputElement | HTMLTextAreaElement;
					// Only legitimate input targets receive the value write.
					const tag = (node as Element).tagName;
					if (tag !== 'INPUT' && tag !== 'TEXTAREA') return false;
					el.value = action.value;
					el.dispatchEvent(new Event('input', { bubbles: true }));
					return true;
				}
				case 'keydown': {
					if (node.nodeType !== 1) return false;
					(node as Element).dispatchEvent(
						new KeyboardEvent('keydown', {
							key: action.key,
							bubbles: true,
							cancelable: true
						})
					);
					return true;
				}
			}
		}
	};
}
