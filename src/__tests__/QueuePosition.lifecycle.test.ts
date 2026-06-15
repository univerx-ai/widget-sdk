import {
	describe,
	it,
	expect,
	vi,
	beforeEach,
	afterEach,
	type Mock,
	type MockInstance
} from 'vitest';
import { QueuePosition } from '../components/QueuePosition';
import {
	installQueueLifecycle,
	installQueueHeartbeat,
	type QueueLifecycleOptions,
	type QueueHeartbeatOptions
} from '../services/QueueLifecycle';
import type { QueueTicket, ResolvedWidgetConfig } from '../types';

/**
 * Cross-cutting CL-18 coverage: CL-10 (`installQueueLifecycle`) and CL-11
 * (`installQueueHeartbeat`) each ship their own unit tests; these tests lock
 * down the *wiring* of both helpers into `QueuePosition` so a future refactor
 * can't silently break the abandon-on-close or heartbeat-while-waiting
 * contract. Assertions are on observable behaviour (sendBeacon called / not
 * called, fetch called / not called), never on private component state.
 */

// --- QueueSSE mock (mirrors QueuePosition.test.ts so mount() doesn't open a
// real EventSource; lets each test drive SSE events synchronously). ---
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

// --- QueueLifecycle partial mock: call THROUGH to the real helpers (so the
// heartbeat genuinely fetches and the lifecycle genuinely beacons) while
// recording the install calls and wrapping the returned disposers in spies
// so we can assert they are invoked on unmount. ---
const lcState = vi.hoisted(() => ({
	lifecycleOpts: [] as QueueLifecycleOptions[],
	heartbeatOpts: [] as QueueHeartbeatOptions[],
	lifecycleDisposers: [] as Array<Mock<() => void>>,
	heartbeatDisposers: [] as Array<Mock<() => void>>
}));

vi.mock('../services/QueueLifecycle', async (importOriginal) => {
	const actual = await importOriginal<typeof import('../services/QueueLifecycle')>();
	const installQueueLifecycle = vi.fn((opts: QueueLifecycleOptions) => {
		lcState.lifecycleOpts.push(opts);
		const realDispose = actual.installQueueLifecycle(opts);
		const spyDispose = vi.fn(() => realDispose());
		lcState.lifecycleDisposers.push(spyDispose);
		return spyDispose;
	});
	const installQueueHeartbeat = vi.fn((opts: QueueHeartbeatOptions) => {
		lcState.heartbeatOpts.push(opts);
		const realDispose = actual.installQueueHeartbeat(opts);
		const spyDispose = vi.fn(() => realDispose());
		lcState.heartbeatDisposers.push(spyDispose);
		return spyDispose;
	});
	return { ...actual, installQueueLifecycle, installQueueHeartbeat };
});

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

const HEARTBEAT_URL = 'https://api.test.com/api/v1/public/widget/queue/heartbeat/ticket-1';
const ABANDON_URL = 'https://api.test.com/api/v1/public/widget/queue/abandon/ticket-1';

/**
 * jsdom's `document.visibilityState` is read-only; it must be re-stubbed via
 * `Object.defineProperty`. Abstracted here per CL-18 §3.
 */
function setVisibility(value: 'visible' | 'hidden'): void {
	Object.defineProperty(document, 'visibilityState', {
		configurable: true,
		get: () => value
	});
}

/**
 * jsdom does not implement `navigator.sendBeacon`, so `vi.spyOn` would throw
 * on a missing property. Ensure it exists, then spy on it. The spy is tracked
 * module-side and restored in `afterEach` (CL-18 §3 "reset between tests").
 * We restore *this* spy specifically rather than `vi.restoreAllMocks()` so the
 * call-through `QueueLifecycle` module mock keeps its implementation between
 * tests.
 */
type SendBeaconSpy = MockInstance<(url: string | URL, data?: BodyInit | null) => boolean>;
let beaconSpy: SendBeaconSpy | undefined;

function spySendBeacon(returnValue = true): SendBeaconSpy {
	beaconSpy?.mockRestore();
	if (typeof navigator.sendBeacon !== 'function') {
		Object.defineProperty(navigator, 'sendBeacon', {
			configurable: true,
			writable: true,
			value: () => true
		});
	}
	beaconSpy = vi.spyOn(navigator, 'sendBeacon').mockReturnValue(returnValue);
	return beaconSpy;
}

/** Resolve `installLifecycle()`'s `await getToken()` and the fire-on-mount
 *  heartbeat tick under fake timers. */
async function settle(): Promise<void> {
	await vi.advanceTimersByTimeAsync(0);
	await Promise.resolve();
	await Promise.resolve();
	await vi.advanceTimersByTimeAsync(0);
}

function makeQueuePosition(onSessionReady: () => void = vi.fn()): QueuePosition {
	const qp = new QueuePosition(
		config,
		ticket,
		async () => 'token',
		() => onSessionReady(),
		vi.fn()
	);
	const container = document.createElement('div');
	document.body.appendChild(container);
	qp.mount(container);
	return qp;
}

describe('QueuePosition lifecycle + heartbeat wiring (CL-18)', () => {
	beforeEach(() => {
		document.body.innerHTML = '';
		sseState.instances = [];
		lcState.lifecycleOpts = [];
		lcState.heartbeatOpts = [];
		lcState.lifecycleDisposers = [];
		lcState.heartbeatDisposers = [];
		vi.mocked(installQueueLifecycle).mockClear();
		vi.mocked(installQueueHeartbeat).mockClear();
		vi.useFakeTimers();
		vi.unstubAllGlobals();
		setVisibility('visible');
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
		beaconSpy?.mockRestore();
		beaconSpy = undefined;
		// clearAllMocks resets call history only; it keeps the call-through
		// QueueLifecycle module-mock implementation intact for the next test.
		vi.clearAllMocks();
		setVisibility('visible');
	});

	it('mount_installs_lifecycle_and_heartbeat', async () => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 204 })));
		spySendBeacon();

		const qp = makeQueuePosition();
		await settle();

		expect(vi.mocked(installQueueLifecycle)).toHaveBeenCalledTimes(1);
		expect(vi.mocked(installQueueHeartbeat)).toHaveBeenCalledTimes(1);
		expect(lcState.lifecycleOpts[0]?.ticketId).toBe('ticket-1');
		expect(lcState.heartbeatOpts[0]?.ticketId).toBe('ticket-1');

		qp.unmount();
	});

	it('unmount_disposes_both', async () => {
		const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
		vi.stubGlobal('fetch', fetchMock);
		const sendBeacon = spySendBeacon();

		const qp = makeQueuePosition();
		await settle();

		const lifecycleDispose = lcState.lifecycleDisposers[0];
		const heartbeatDispose = lcState.heartbeatDisposers[0];
		expect(lifecycleDispose).toBeTypeOf('function');
		expect(heartbeatDispose).toBeTypeOf('function');

		qp.unmount();

		expect(lifecycleDispose).toHaveBeenCalledTimes(1);
		expect(heartbeatDispose).toHaveBeenCalledTimes(1);

		// Observable proof the disposers actually detached the handlers: a
		// post-unmount pagehide must not fire another beacon, and advancing
		// past an interval must not produce another heartbeat fetch.
		const beaconCallsAtUnmount = sendBeacon.mock.calls.length;
		const fetchCallsAtUnmount = fetchMock.mock.calls.length;
		window.dispatchEvent(new Event('pagehide'));
		await vi.advanceTimersByTimeAsync(30_000);
		expect(sendBeacon.mock.calls.length).toBe(beaconCallsAtUnmount);
		expect(fetchMock.mock.calls.length).toBe(fetchCallsAtUnmount);
	});

	it('status_transition_waiting_to_assigned_stops_heartbeat_on_first_tick', async () => {
		const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
		vi.stubGlobal('fetch', fetchMock);
		spySendBeacon();

		// Mirror WidgetClient.cleanupFlowComponents: session_ready hands off to
		// the video view, which unmounts QueuePosition. That is what makes the
		// waiting -> assigned transition stop the heartbeat.
		let qp: QueuePosition | null = null;
		qp = new QueuePosition(
			config,
			ticket,
			async () => 'token',
			() => qp?.unmount(),
			vi.fn()
		);
		const container = document.createElement('div');
		document.body.appendChild(container);
		qp.mount(container);
		await settle();

		// Fire-on-mount heartbeat tick fired exactly once while waiting+visible.
		expect(fetchMock).toHaveBeenCalledTimes(1);
		expect(fetchMock.mock.calls[0]?.[0]).toBe(HEARTBEAT_URL);

		// waiting -> assigned via session_ready -> onSessionReady -> unmount.
		sseState.instances[0].options.onEvent('session_ready', {
			ticket_id: 'ticket-1',
			session_id: 'session-1'
		});
		await settle();

		const callsAfterAssign = fetchMock.mock.calls.length;

		// Advance well past the next interval(s): no further heartbeat fetches.
		await vi.advanceTimersByTimeAsync(45_000);
		expect(fetchMock.mock.calls.length).toBe(callsAfterAssign);
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it('status_transition_waiting_to_assigned_stops_abandon_beacon', async () => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 204 })));
		const sendBeacon = spySendBeacon();

		// onSessionReady is a no-op spy here: QueuePosition stays mounted with
		// its lifecycle listeners attached so we can test the abandon gate.
		const qp = makeQueuePosition();
		await settle();

		// ticket_assigned flips localStatus to 'assigned' without unmounting.
		sseState.instances[0].options.onEvent('ticket_assigned', {
			ticket_id: 'ticket-1',
			agent_id: 'agent-1'
		});

		window.dispatchEvent(new Event('pagehide'));

		expect(sendBeacon).not.toHaveBeenCalled();

		qp.unmount();
		// Teardown while assigned must also not abandon.
		expect(sendBeacon).not.toHaveBeenCalled();
	});

	it('pagehide_during_assigned_does_not_abandon_but_visibility_resume_still_heartbeats', async () => {
		const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
		vi.stubGlobal('fetch', fetchMock);
		const sendBeacon = spySendBeacon();

		const qp = makeQueuePosition();
		await settle();

		// Fire-on-mount heartbeat (still waiting+visible).
		expect(fetchMock).toHaveBeenCalledTimes(1);

		// Flip to assigned (heartbeat-active state; abandon-inactive state).
		sseState.instances[0].options.onEvent('ticket_assigned', {
			ticket_id: 'ticket-1',
			agent_id: 'agent-1'
		});

		// Background the tab, then pagehide: assigned must NOT abandon.
		setVisibility('hidden');
		document.dispatchEvent(new Event('visibilitychange'));
		window.dispatchEvent(new Event('pagehide'));
		expect(sendBeacon).not.toHaveBeenCalled();

		const callsWhileHidden = fetchMock.mock.calls.length;

		// Return to visible: the heartbeat's own visibilitychange listener
		// fires one immediate tick (assigned is still a heartbeatable state —
		// QueuePosition has no waiting-revert path; the observable contract is
		// "resume heartbeats without abandoning").
		setVisibility('visible');
		document.dispatchEvent(new Event('visibilitychange'));
		await settle();

		expect(sendBeacon).not.toHaveBeenCalled();
		const calls = fetchMock.mock.calls;
		expect(calls.length).toBeGreaterThan(callsWhileHidden);
		expect(calls[calls.length - 1]?.[0]).toBe(HEARTBEAT_URL);

		qp.unmount();
	});

	it('network_failure_on_heartbeat_does_not_break_subsequent_ticks', async () => {
		const fetchMock = vi
			.fn()
			.mockRejectedValueOnce(new Error('network down'))
			.mockResolvedValue(new Response(null, { status: 204 }));
		vi.stubGlobal('fetch', fetchMock);
		spySendBeacon();

		const qp = makeQueuePosition();
		// Fire-on-mount tick #1 rejects; the helper swallows it (server
		// timeout is authoritative) and must not abort the interval timer.
		await settle();
		expect(fetchMock).toHaveBeenCalledTimes(1);

		// Advance one 15s interval -> tick #2 resolves. Exactly two calls.
		await vi.advanceTimersByTimeAsync(15_000);
		expect(fetchMock).toHaveBeenCalledTimes(2);

		// Advance a second interval -> tick #3 still fires (subsequent ticks
		// are not broken by the earlier rejection).
		await vi.advanceTimersByTimeAsync(15_000);
		expect(fetchMock).toHaveBeenCalledTimes(3);
		expect(fetchMock.mock.calls.every((c) => c[0] === HEARTBEAT_URL)).toBe(true);

		qp.unmount();
	});

	it('abandon_url_and_heartbeat_url_are_wired_consistently', async () => {
		const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
		vi.stubGlobal('fetch', fetchMock);
		const sendBeacon = spySendBeacon();

		const qp = makeQueuePosition();
		await settle();

		expect(fetchMock.mock.calls[0]?.[0]).toBe(HEARTBEAT_URL);

		qp.unmount(); // still waiting -> teardown abandon beacon
		expect(sendBeacon).toHaveBeenCalledTimes(1);
		expect(sendBeacon.mock.calls[0]?.[0]).toBe(ABANDON_URL);
	});
});
