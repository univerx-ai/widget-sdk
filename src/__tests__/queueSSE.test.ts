import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueueSSE } from '../services/QueueSSE';

/** Build a ReadableStream that emits SSE-formatted `event/data` lines. */
function createSseStream(events: Array<{ event?: string; data: string; id?: string }>) {
	const chunks = events.map((e) => {
		let s = '';
		if (e.event) s += `event: ${e.event}\n`;
		if (e.id) s += `id: ${e.id}\n`;
		s += `data: ${e.data}\n\n`;
		return s;
	});
	return new ReadableStream<Uint8Array>({
		start(controller) {
			for (const c of chunks) controller.enqueue(new TextEncoder().encode(c));
			controller.close();
		}
	});
}

function streamResponse(
	events: Array<{ event?: string; data: string; id?: string }>,
	status = 200
): Response {
	return {
		ok: status >= 200 && status < 300,
		status,
		body: createSseStream(events)
	} as unknown as Response;
}

describe('QueueSSE', () => {
	beforeEach(() => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
	});

	afterEach(() => {
		vi.unstubAllGlobals();
		vi.useRealTimers();
	});

	it('connects to the bearer-auth widget queue stream URL', async () => {
		const fetchMock = vi.fn((_url: string, _init: RequestInit) =>
			Promise.resolve(streamResponse([]))
		);
		vi.stubGlobal('fetch', fetchMock);

		const sse = new QueueSSE({
			apiUrl: 'https://api.test.com',
			ticketId: 'ticket-1',
			getToken: async () => 'tok-abc',
			onEvent: vi.fn()
		});

		sse.connect();
		await vi.advanceTimersByTimeAsync(10);

		expect(fetchMock).toHaveBeenCalledTimes(1);
		const [url, init] = fetchMock.mock.calls[0];
		expect(url).toBe('https://api.test.com/api/v1/public/widget/queue/stream?ticket_id=ticket-1');
		expect(init.method).toBe('GET');
		const headers = init.headers as Record<string, string>;
		expect(headers.Authorization).toBe('Bearer tok-abc');
		expect(headers.Accept).toBe('text/event-stream');
		// Token MUST NOT appear in the URL — that's the bug C12a fixes.
		expect(url).not.toContain('token=');

		sse.disconnect();
	});

	it('does not duplicate /api/v1 when apiUrl already includes it', async () => {
		const fetchMock = vi.fn((_url: string, _init: RequestInit) =>
			Promise.resolve(streamResponse([]))
		);
		vi.stubGlobal('fetch', fetchMock);

		const sse = new QueueSSE({
			apiUrl: 'https://api.test.com/api/v1',
			ticketId: 'ticket-1',
			getToken: async () => 'tok-abc',
			onEvent: vi.fn()
		});

		sse.connect();
		await vi.advanceTimersByTimeAsync(10);

		const [url] = fetchMock.mock.calls[0];
		expect(url).toBe('https://api.test.com/api/v1/public/widget/queue/stream?ticket_id=ticket-1');

		sse.disconnect();
	});

	it('dispatches parsed events to the handler with the backend event names', async () => {
		const onEvent = vi.fn();
		vi.stubGlobal(
			'fetch',
			vi.fn(() =>
				Promise.resolve(
					streamResponse([
						{ event: 'connected', data: JSON.stringify({ ticket_id: 't1' }) },
						{
							event: 'queue_position',
							data: JSON.stringify({ ticket_id: 't1', position: 2, estimated_wait_seconds: 60 })
						},
						{
							event: 'session_ready',
							data: JSON.stringify({ ticket_id: 't1', session_id: 's1' })
						}
					])
				)
			)
		);

		const sse = new QueueSSE({
			apiUrl: 'https://api.test.com',
			ticketId: 't1',
			getToken: async () => 'tok',
			onEvent
		});

		sse.connect();
		await vi.advanceTimersByTimeAsync(10);

		expect(onEvent).toHaveBeenNthCalledWith(1, 'connected', { ticket_id: 't1' });
		expect(onEvent).toHaveBeenNthCalledWith(2, 'queue_position', {
			ticket_id: 't1',
			position: 2,
			estimated_wait_seconds: 60
		});
		expect(onEvent).toHaveBeenNthCalledWith(3, 'session_ready', {
			ticket_id: 't1',
			session_id: 's1'
		});

		sse.disconnect();
	});

	it('reports an error and reconnects on fetch network failure', async () => {
		const onError = vi.fn();
		let calls = 0;
		const fetchMock = vi.fn(() => {
			calls++;
			if (calls === 1) return Promise.reject(new TypeError('network down'));
			return Promise.resolve(streamResponse([{ event: 'connected', data: '{}' }]));
		});
		vi.stubGlobal('fetch', fetchMock);

		const sse = new QueueSSE({
			apiUrl: 'https://api.test.com',
			ticketId: 't1',
			getToken: async () => 'tok',
			onEvent: vi.fn(),
			onError
		});

		sse.connect();
		await vi.advanceTimersByTimeAsync(10);
		expect(onError).toHaveBeenCalledTimes(1);

		// First backoff: min(1000 * 2^0, 30000) * (0.8..1.2) ≤ 1200ms
		await vi.advanceTimersByTimeAsync(1500);
		expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(2);

		sse.disconnect();
	});

	it('reports an error and reconnects on non-2xx response', async () => {
		const onError = vi.fn();
		let calls = 0;
		const fetchMock = vi.fn(() => {
			calls++;
			if (calls === 1) return Promise.resolve(streamResponse([], 500));
			return Promise.resolve(streamResponse([{ event: 'connected', data: '{}' }]));
		});
		vi.stubGlobal('fetch', fetchMock);

		const sse = new QueueSSE({
			apiUrl: 'https://api.test.com',
			ticketId: 't1',
			getToken: async () => 'tok',
			onEvent: vi.fn(),
			onError
		});

		sse.connect();
		await vi.advanceTimersByTimeAsync(10);
		expect(onError).toHaveBeenCalledTimes(1);

		await vi.advanceTimersByTimeAsync(1500);
		expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(2);

		sse.disconnect();
	});

	it('re-fetches a fresh token on every reconnect attempt', async () => {
		const tokens = ['tok-1', 'tok-2', 'tok-3'];
		let issued = 0;
		const getToken = vi.fn(async () => tokens[issued++] ?? null);

		let calls = 0;
		const fetchMock = vi.fn((_url: string, _init: RequestInit) => {
			calls++;
			// Drop the first two streams immediately so the client reconnects.
			if (calls < 3) return Promise.resolve(streamResponse([]));
			return Promise.resolve(streamResponse([{ event: 'connected', data: '{}' }]));
		});
		vi.stubGlobal('fetch', fetchMock);

		const sse = new QueueSSE({
			apiUrl: 'https://api.test.com',
			ticketId: 't1',
			getToken,
			onEvent: vi.fn()
		});

		sse.connect();
		// Advance enough time to walk past two reconnect backoffs (max 1.2s + 2.4s).
		await vi.advanceTimersByTimeAsync(5000);

		// At least three calls — one per reconnect — each with a *new* token.
		expect(getToken.mock.calls.length).toBeGreaterThanOrEqual(3);
		const seenAuth = fetchMock.mock.calls
			.map((c) => c[1].headers as Record<string, string>)
			.map((h) => h.Authorization);
		expect(seenAuth.slice(0, 3)).toEqual(['Bearer tok-1', 'Bearer tok-2', 'Bearer tok-3']);

		sse.disconnect();
	});

	it('disconnect() aborts the in-flight fetch and stops further reconnects', async () => {
		const fetchMock = vi.fn(
			(_url: string, init: RequestInit) =>
				new Promise<Response>((_, reject) => {
					init.signal?.addEventListener('abort', () =>
						reject(new DOMException('aborted', 'AbortError'))
					);
				})
		);
		vi.stubGlobal('fetch', fetchMock);

		const sse = new QueueSSE({
			apiUrl: 'https://api.test.com',
			ticketId: 't1',
			getToken: async () => 'tok',
			onEvent: vi.fn(),
			onError: vi.fn()
		});

		sse.connect();
		await vi.advanceTimersByTimeAsync(10);
		expect(fetchMock).toHaveBeenCalledTimes(1);

		sse.disconnect();

		// No additional fetch should occur even after a long delay.
		await vi.advanceTimersByTimeAsync(60_000);
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it('reports an error when getToken returns null', async () => {
		const onError = vi.fn();
		const fetchMock = vi.fn();
		vi.stubGlobal('fetch', fetchMock);

		const sse = new QueueSSE({
			apiUrl: 'https://api.test.com',
			ticketId: 't1',
			getToken: async () => null,
			onEvent: vi.fn(),
			onError
		});

		sse.connect();
		await vi.advanceTimersByTimeAsync(10);

		expect(fetchMock).not.toHaveBeenCalled();
		expect(onError).toHaveBeenCalledWith(expect.any(Error));

		sse.disconnect();
	});
});
