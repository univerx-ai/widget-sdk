import type { WidgetEvent, WidgetEventCallback } from './types';

/** Simple typed event emitter for the widget SDK */
export class EventEmitter {
	private listeners: Map<WidgetEvent, Set<WidgetEventCallback>> = new Map();

	on(event: WidgetEvent, callback: WidgetEventCallback): void {
		if (!this.listeners.has(event)) {
			this.listeners.set(event, new Set());
		}
		this.listeners.get(event)!.add(callback);
	}

	off(event: WidgetEvent, callback: WidgetEventCallback): void {
		this.listeners.get(event)?.delete(callback);
	}

	emit(event: WidgetEvent, ...args: unknown[]): void {
		this.listeners.get(event)?.forEach((cb) => cb(...args));
	}

	removeAll(): void {
		this.listeners.clear();
	}
}
