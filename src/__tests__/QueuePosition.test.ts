import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueuePosition } from '../components/QueuePosition';
import type { QueueTicket, ResolvedWidgetConfig } from '../types';

const sseState = vi.hoisted(() => ({
	instances: [] as Array<{
		options: {
			onEvent: (type: string, payload: unknown) => void;
			apiUrl: string;
			ticketId: string;
		};
		connect: ReturnType<typeof vi.fn>;
		disconnect: ReturnType<typeof vi.fn>;
	}>
}));

vi.mock('../services/QueueSSE', () => ({
	QueueSSE: class {
		options: (typeof sseState.instances)[number]['options'];
		connect = vi.fn();
		disconnect = vi.fn();

		constructor(options: (typeof sseState.instances)[number]['options']) {
			this.options = options;
			sseState.instances.push(this);
		}
	}
}));

vi.mock('../validation', () => ({
	cancelTicket: vi.fn().mockResolvedValue(undefined)
}));

const config: ResolvedWidgetConfig = {
	widgetKey: 'wk_test',
	apiUrl: 'https://api.test.com/api/v1',
	position: 'bottom-right',
	greeting: 'Hello',
	primaryColor: '#4F46E5',
	fontFamily: 'system',
	borderRadius: 'md',
	buttonShape: 'rounded',
	darkMode: false,
	locale: 'en'
};

const ticket: QueueTicket = {
	ticketId: 'ticket-1',
	ticketNumber: 1,
	position: 1,
	estimatedWaitSeconds: 60
};

/** Wait one microtask plus a macrotask so async `installLifecycle()` resolves. */
async function flushAsync(): Promise<void> {
	await Promise.resolve();
	await new Promise((r) => setTimeout(r, 0));
}

describe('QueuePosition', () => {
	beforeEach(() => {
		document.body.innerHTML = '';
		sseState.instances = [];
		vi.unstubAllGlobals();
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('launches handoff only after session_ready supplies a session id', () => {
		const onSessionReady = vi.fn();
		const queuePosition = new QueuePosition(
			config,
			ticket,
			async () => 'token',
			onSessionReady,
			vi.fn()
		);
		const container = document.createElement('div');
		document.body.appendChild(container);

		queuePosition.mount(container);

		const sse = sseState.instances[0];
		expect(sse.options.apiUrl).toBe('https://api.test.com/api/v1');
		expect(sse.options.ticketId).toBe('ticket-1');
		expect(sse.connect).toHaveBeenCalledOnce();

		sse.options.onEvent('ticket_assigned', { ticket_id: 'ticket-1', agent_id: 'agent-1' });
		expect(onSessionReady).not.toHaveBeenCalled();
		expect(sse.disconnect).not.toHaveBeenCalled();

		sse.options.onEvent('session_ready', {
			ticket_id: 'ticket-1',
			session_id: 'session-1',
			session_url: 'https://app.test.com/call/session-1',
			session_token: 'visitor-token'
		});

		expect(sse.disconnect).toHaveBeenCalledOnce();
		expect(onSessionReady).toHaveBeenCalledWith({
			sessionId: 'session-1',
			sessionUrl: 'https://app.test.com/call/session-1',
			sessionToken: 'visitor-token'
		});

		queuePosition.unmount();
	});

	it('unmount_during_waiting_calls_sendBeacon_to_abandon', async () => {
		const sendBeacon = vi.fn().mockReturnValue(true);
		vi.stubGlobal('navigator', { ...navigator, sendBeacon });

		const queuePosition = new QueuePosition(config, ticket, async () => 'token', vi.fn(), vi.fn());
		const container = document.createElement('div');
		document.body.appendChild(container);

		queuePosition.mount(container);
		await flushAsync();

		queuePosition.unmount();

		expect(sendBeacon).toHaveBeenCalledTimes(1);
		const [url] = sendBeacon.mock.calls[0];
		expect(url).toBe('https://api.test.com/api/v1/public/widget/queue/abandon/ticket-1');
	});

	it('unmount_after_assignment_does_not_call_sendBeacon', async () => {
		const sendBeacon = vi.fn().mockReturnValue(true);
		vi.stubGlobal('navigator', { ...navigator, sendBeacon });

		const onSessionReady = vi.fn();
		const queuePosition = new QueuePosition(
			config,
			ticket,
			async () => 'token',
			onSessionReady,
			vi.fn()
		);
		const container = document.createElement('div');
		document.body.appendChild(container);

		queuePosition.mount(container);
		await flushAsync();

		const sse = sseState.instances[0];
		sse.options.onEvent('session_ready', {
			ticket_id: 'ticket-1',
			session_id: 'session-1'
		});

		queuePosition.unmount();

		expect(sendBeacon).not.toHaveBeenCalled();
	});

	it('unmount_after_ticket_assigned_does_not_call_sendBeacon', async () => {
		const sendBeacon = vi.fn().mockReturnValue(true);
		vi.stubGlobal('navigator', { ...navigator, sendBeacon });

		const queuePosition = new QueuePosition(config, ticket, async () => 'token', vi.fn(), vi.fn());
		const container = document.createElement('div');
		document.body.appendChild(container);

		queuePosition.mount(container);
		await flushAsync();

		const sse = sseState.instances[0];
		sse.options.onEvent('ticket_assigned', {
			ticket_id: 'ticket-1',
			agent_id: 'agent-1'
		});

		queuePosition.unmount();

		expect(sendBeacon).not.toHaveBeenCalled();
	});

	it('unmount_after_ticket_cancelled_does_not_call_sendBeacon', async () => {
		const sendBeacon = vi.fn().mockReturnValue(true);
		vi.stubGlobal('navigator', { ...navigator, sendBeacon });

		const queuePosition = new QueuePosition(config, ticket, async () => 'token', vi.fn(), vi.fn());
		const container = document.createElement('div');
		document.body.appendChild(container);

		queuePosition.mount(container);
		await flushAsync();

		const sse = sseState.instances[0];
		sse.options.onEvent('ticket_cancelled', { ticket_id: 'ticket-1' });

		queuePosition.unmount();

		expect(sendBeacon).not.toHaveBeenCalled();
	});

	it('pagehide_fires_beacon_when_still_waiting', async () => {
		const sendBeacon = vi.fn().mockReturnValue(true);
		vi.stubGlobal('navigator', { ...navigator, sendBeacon });

		const queuePosition = new QueuePosition(config, ticket, async () => 'token', vi.fn(), vi.fn());
		const container = document.createElement('div');
		document.body.appendChild(container);

		queuePosition.mount(container);
		await flushAsync();

		window.dispatchEvent(new Event('pagehide'));

		expect(sendBeacon).toHaveBeenCalledOnce();
		const [url] = sendBeacon.mock.calls[0];
		expect(url).toBe('https://api.test.com/api/v1/public/widget/queue/abandon/ticket-1');

		queuePosition.unmount();
	});

	it('unmount_disposes_lifecycle_listener', async () => {
		const sendBeacon = vi.fn().mockReturnValue(true);
		vi.stubGlobal('navigator', { ...navigator, sendBeacon });

		const queuePosition = new QueuePosition(config, ticket, async () => 'token', vi.fn(), vi.fn());
		const container = document.createElement('div');
		document.body.appendChild(container);

		queuePosition.mount(container);
		await flushAsync();

		queuePosition.unmount();
		// The teardown-beacon fires once during unmount (status still 'waiting').
		expect(sendBeacon).toHaveBeenCalledTimes(1);

		// After unmount, the lifecycle listeners must be detached — a stray
		// pagehide should not fire another beacon.
		window.dispatchEvent(new Event('pagehide'));
		expect(sendBeacon).toHaveBeenCalledTimes(1);
	});
});
