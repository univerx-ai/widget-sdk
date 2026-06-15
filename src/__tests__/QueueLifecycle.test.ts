import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
	fireAbandonBeacon,
	installQueueLifecycle,
	type QueueLifecycleStatus
} from '../services/QueueLifecycle';

type AddEventCall = readonly [string, EventListenerOrEventListenerObject, ...unknown[]];

function makeOpts(overrides: {
	status?: QueueLifecycleStatus | (() => QueueLifecycleStatus);
	onAbandon?: () => void;
	apiUrl?: string;
	ticketId?: string;
	sessionToken?: string;
}) {
	const fallback: QueueLifecycleStatus =
		overrides.status === undefined
			? 'waiting'
			: typeof overrides.status === 'function'
				? 'waiting'
				: overrides.status;
	const resolveStatus: () => QueueLifecycleStatus =
		typeof overrides.status === 'function' ? overrides.status : () => fallback;
	return {
		apiUrl: overrides.apiUrl ?? 'https://api.test.com/api/v1',
		ticketId: overrides.ticketId ?? 'ticket-1',
		sessionToken: overrides.sessionToken ?? 'tok-abc',
		getStatus: resolveStatus,
		onAbandon: overrides.onAbandon
	};
}

describe('QueueLifecycle', () => {
	beforeEach(() => {
		vi.unstubAllGlobals();
	});

	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it('installs_three_listeners — pagehide, beforeunload, visibilitychange', () => {
		const windowSpy = vi.spyOn(window, 'addEventListener');
		const documentSpy = vi.spyOn(document, 'addEventListener');

		const dispose = installQueueLifecycle(makeOpts({ status: 'waiting' }));

		const winEvents = windowSpy.mock.calls
			.map((c) => (c as unknown as AddEventCall)[0])
			.filter((name) => name === 'pagehide' || name === 'beforeunload');
		const docEvents = documentSpy.mock.calls
			.map((c) => (c as unknown as AddEventCall)[0])
			.filter((name) => name === 'visibilitychange');

		expect(winEvents).toEqual(expect.arrayContaining(['pagehide', 'beforeunload']));
		expect(winEvents).toHaveLength(2);
		expect(docEvents).toEqual(['visibilitychange']);

		dispose();
	});

	it('disposer_removes_all_three', () => {
		const windowRemove = vi.spyOn(window, 'removeEventListener');
		const documentRemove = vi.spyOn(document, 'removeEventListener');

		const dispose = installQueueLifecycle(makeOpts({ status: 'waiting' }));
		dispose();

		const winRemoved = windowRemove.mock.calls
			.map((c) => (c as unknown as AddEventCall)[0])
			.filter((name) => name === 'pagehide' || name === 'beforeunload');
		const docRemoved = documentRemove.mock.calls
			.map((c) => (c as unknown as AddEventCall)[0])
			.filter((name) => name === 'visibilitychange');

		expect(winRemoved).toEqual(expect.arrayContaining(['pagehide', 'beforeunload']));
		expect(winRemoved).toHaveLength(2);
		expect(docRemoved).toEqual(['visibilitychange']);
	});

	it('pagehide_fires_sendBeacon_when_waiting', () => {
		const sendBeacon = vi.fn().mockReturnValue(true);
		vi.stubGlobal('navigator', { ...navigator, sendBeacon });
		const onAbandon = vi.fn();

		const dispose = installQueueLifecycle(
			makeOpts({
				status: 'waiting',
				onAbandon,
				apiUrl: 'https://api.test.com',
				ticketId: 'ticket-xyz'
			})
		);

		window.dispatchEvent(new Event('pagehide'));

		expect(sendBeacon).toHaveBeenCalledTimes(1);
		const [url, body] = sendBeacon.mock.calls[0];
		expect(url).toBe('https://api.test.com/api/v1/public/widget/queue/abandon/ticket-xyz');
		expect(body).toBeInstanceOf(Blob);
		expect(onAbandon).toHaveBeenCalledOnce();

		dispose();
	});

	it('pagehide_does_not_fire_when_assigned', () => {
		const sendBeacon = vi.fn().mockReturnValue(true);
		vi.stubGlobal('navigator', { ...navigator, sendBeacon });

		const dispose = installQueueLifecycle(makeOpts({ status: 'assigned' }));

		window.dispatchEvent(new Event('pagehide'));

		expect(sendBeacon).not.toHaveBeenCalled();

		dispose();
	});

	it('pagehide_does_not_fire_when_in_progress', () => {
		const sendBeacon = vi.fn().mockReturnValue(true);
		vi.stubGlobal('navigator', { ...navigator, sendBeacon });

		const dispose = installQueueLifecycle(makeOpts({ status: 'in_progress' }));

		window.dispatchEvent(new Event('pagehide'));

		expect(sendBeacon).not.toHaveBeenCalled();

		dispose();
	});

	it('beforeunload_fires_sendBeacon_when_waiting', () => {
		const sendBeacon = vi.fn().mockReturnValue(true);
		vi.stubGlobal('navigator', { ...navigator, sendBeacon });

		const dispose = installQueueLifecycle(makeOpts({ status: 'waiting' }));

		window.dispatchEvent(new Event('beforeunload'));

		expect(sendBeacon).toHaveBeenCalledOnce();

		dispose();
	});

	it('visibilitychange_only_fires_when_hidden', () => {
		const sendBeacon = vi.fn().mockReturnValue(true);
		vi.stubGlobal('navigator', { ...navigator, sendBeacon });

		const dispose = installQueueLifecycle(makeOpts({ status: 'waiting' }));

		Object.defineProperty(document, 'visibilityState', {
			configurable: true,
			get: () => 'visible'
		});
		document.dispatchEvent(new Event('visibilitychange'));
		expect(sendBeacon).not.toHaveBeenCalled();

		Object.defineProperty(document, 'visibilityState', {
			configurable: true,
			get: () => 'hidden'
		});
		document.dispatchEvent(new Event('visibilitychange'));
		expect(sendBeacon).toHaveBeenCalledOnce();

		dispose();
	});

	it('onAbandon_not_called_when_sendBeacon_returns_false', () => {
		const sendBeacon = vi.fn().mockReturnValue(false);
		vi.stubGlobal('navigator', { ...navigator, sendBeacon });
		const onAbandon = vi.fn();

		const dispose = installQueueLifecycle(makeOpts({ status: 'waiting', onAbandon }));
		window.dispatchEvent(new Event('pagehide'));

		expect(sendBeacon).toHaveBeenCalledOnce();
		expect(onAbandon).not.toHaveBeenCalled();

		dispose();
	});

	it('disposer_blocks_later_pagehide_from_firing_beacon', () => {
		const sendBeacon = vi.fn().mockReturnValue(true);
		vi.stubGlobal('navigator', { ...navigator, sendBeacon });

		const dispose = installQueueLifecycle(makeOpts({ status: 'waiting' }));
		dispose();
		window.dispatchEvent(new Event('pagehide'));

		expect(sendBeacon).not.toHaveBeenCalled();
	});

	it('fireAbandonBeacon_returns_false_when_sendBeacon_missing', () => {
		vi.stubGlobal('navigator', {});
		expect(fireAbandonBeacon('https://api.test.com', 'ticket-1')).toBe(false);
	});
});
