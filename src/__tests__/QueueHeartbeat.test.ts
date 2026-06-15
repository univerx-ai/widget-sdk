import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { installQueueHeartbeat, type QueueHeartbeatOptions } from '../services/QueueLifecycle';

function setVisibility(value: 'visible' | 'hidden'): void {
	Object.defineProperty(document, 'visibilityState', {
		configurable: true,
		get: () => value
	});
}

function makeOpts(overrides: Partial<QueueHeartbeatOptions> = {}): QueueHeartbeatOptions {
	return {
		apiUrl: 'https://api.test.com',
		ticketId: 'ticket-123',
		sessionToken: 'tok-abc',
		intervalMs: 15_000,
		isActive: () => true,
		onTick: undefined,
		...overrides
	};
}

describe('installQueueHeartbeat', () => {
	beforeEach(() => {
		setVisibility('visible');
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
		setVisibility('visible');
	});

	it('posts_immediately_on_install', async () => {
		const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
		vi.stubGlobal('fetch', fetchMock);

		const dispose = installQueueHeartbeat(makeOpts({ intervalMs: 60_000 }));

		// Microtask-flush so the fire-on-mount tick runs before we assert.
		await Promise.resolve();
		await Promise.resolve();

		expect(fetchMock).toHaveBeenCalledTimes(1);
		const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
		expect(url).toBe('https://api.test.com/api/v1/public/widget/queue/heartbeat/ticket-123');
		expect(init.method).toBe('POST');
		expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tok-abc');
		expect(init.credentials).toBe('include');
		expect(init.keepalive).toBe(true);

		dispose();
	});

	it('posts_every_intervalMs', async () => {
		vi.useFakeTimers();
		const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
		vi.stubGlobal('fetch', fetchMock);

		const dispose = installQueueHeartbeat(makeOpts({ intervalMs: 1_000 }));

		// Flush the fire-on-mount tick.
		await vi.advanceTimersByTimeAsync(0);
		expect(fetchMock).toHaveBeenCalledTimes(1);

		// Advance 30s with a 1s interval -> 30 timer ticks on top of the install tick.
		await vi.advanceTimersByTimeAsync(30_000);

		// Expect ~30 additional calls (31 total). Allow ±1 for boundary slop.
		expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(30);
		expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(32);

		dispose();
	});

	it('pauses_while_hidden', async () => {
		vi.useFakeTimers();
		const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
		vi.stubGlobal('fetch', fetchMock);

		setVisibility('hidden');

		const dispose = installQueueHeartbeat(makeOpts({ intervalMs: 1_000 }));

		await vi.advanceTimersByTimeAsync(5_000);

		expect(fetchMock).not.toHaveBeenCalled();

		dispose();
	});

	it('resumes_immediately_on_visibility_returning', async () => {
		vi.useFakeTimers();
		const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
		vi.stubGlobal('fetch', fetchMock);

		setVisibility('hidden');

		const dispose = installQueueHeartbeat(makeOpts({ intervalMs: 60_000 }));

		// Install tick is skipped due to hidden.
		await vi.advanceTimersByTimeAsync(1_000);
		expect(fetchMock).not.toHaveBeenCalled();

		setVisibility('visible');
		document.dispatchEvent(new Event('visibilitychange'));

		// Flush the microtask-scheduled fetch.
		await vi.advanceTimersByTimeAsync(0);

		expect(fetchMock).toHaveBeenCalledTimes(1);

		dispose();
	});

	it('disposer_stops_polling', async () => {
		vi.useFakeTimers();
		const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
		vi.stubGlobal('fetch', fetchMock);

		const dispose = installQueueHeartbeat(makeOpts({ intervalMs: 1_000 }));
		await vi.advanceTimersByTimeAsync(0); // flush install tick
		const callsAtDispose = fetchMock.mock.calls.length;
		dispose();

		await vi.advanceTimersByTimeAsync(10_000);

		expect(fetchMock.mock.calls.length).toBe(callsAtDispose);
	});

	it('disposer_removes_visibilitychange_listener', () => {
		const documentRemove = vi.spyOn(document, 'removeEventListener');
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 204 })));

		const dispose = installQueueHeartbeat(makeOpts({ intervalMs: 60_000 }));
		dispose();

		const docRemoved = documentRemove.mock.calls
			.map((c) => c[0])
			.filter((name) => name === 'visibilitychange');
		expect(docRemoved).toEqual(['visibilitychange']);
	});

	it('silent_on_fetch_failure', async () => {
		const fetchMock = vi.fn().mockRejectedValue(new Error('network down'));
		vi.stubGlobal('fetch', fetchMock);
		const onTick = vi.fn();

		// Must not throw synchronously or asynchronously into the caller.
		const dispose = installQueueHeartbeat(makeOpts({ intervalMs: 60_000, onTick }));

		await Promise.resolve();
		await Promise.resolve();
		await Promise.resolve();

		expect(fetchMock).toHaveBeenCalledTimes(1);
		expect(onTick).toHaveBeenCalledWith(false);

		dispose();
	});

	it('skips_tick_when_isActive_returns_false', async () => {
		vi.useFakeTimers();
		const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
		vi.stubGlobal('fetch', fetchMock);

		const dispose = installQueueHeartbeat(makeOpts({ intervalMs: 1_000, isActive: () => false }));

		await vi.advanceTimersByTimeAsync(5_000);

		expect(fetchMock).not.toHaveBeenCalled();

		dispose();
	});

	it('default_interval_is_15000ms', async () => {
		vi.useFakeTimers();
		const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
		vi.stubGlobal('fetch', fetchMock);

		const opts: QueueHeartbeatOptions = {
			apiUrl: 'https://api.test.com',
			ticketId: 'ticket-default',
			sessionToken: 'tok',
			isActive: () => true
		};
		const dispose = installQueueHeartbeat(opts);

		// Flush install tick.
		await vi.advanceTimersByTimeAsync(0);
		expect(fetchMock).toHaveBeenCalledTimes(1);

		// Advance just under 15s — no new call.
		await vi.advanceTimersByTimeAsync(14_999);
		expect(fetchMock).toHaveBeenCalledTimes(1);

		// Cross the 15s boundary — one more.
		await vi.advanceTimersByTimeAsync(1);
		expect(fetchMock).toHaveBeenCalledTimes(2);

		dispose();
	});
});
