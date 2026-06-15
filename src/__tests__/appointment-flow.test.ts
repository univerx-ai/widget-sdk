import { describe, it, expect, vi, afterEach } from 'vitest';
import { AppointmentFlow } from '../services/AppointmentFlow';
import { AppointmentManageView } from '../components/AppointmentManageView';
import { joinQueue } from '../validation';
import { parseManageLink } from '../appointments/manageLink';
import type { ResolvedWidgetConfig } from '../types';
import type { AppointmentBooked, AppointmentView, TimeSlot } from '../appointments/types';

const config: ResolvedWidgetConfig = {
	widgetKey: 'wk_test',
	apiUrl: 'https://api.test.com',
	position: 'bottom-right',
	greeting: 'Hello',
	primaryColor: '#4F46E5',
	fontFamily: 'system',
	borderRadius: 'md',
	buttonShape: 'rounded',
	darkMode: false,
	locale: 'en'
};

const SLOTS: TimeSlot[] = [
	{ starts_at: '2026-06-10T09:00:00Z', ends_at: '2026-06-10T09:30:00Z', available_capacity: 2 },
	{ starts_at: '2026-06-10T10:00:00Z', ends_at: '2026-06-10T10:30:00Z', available_capacity: 1 }
];

const BOOKED: AppointmentBooked = {
	id: 'aaaaaaaa-1111-2222-3333-444444444444',
	starts_at: '2026-06-10T09:00:00Z',
	ends_at: '2026-06-10T09:30:00Z',
	status: 'confirmed',
	access_token: 'tok-original'
};

const BOOKED_RESCHEDULED: AppointmentBooked = {
	id: 'bbbbbbbb-5555-6666-7777-888888888888',
	starts_at: '2026-06-11T09:00:00Z',
	ends_at: '2026-06-11T09:30:00Z',
	status: 'confirmed',
	access_token: 'tok-new'
};

function viewFor(over: Partial<AppointmentView> = {}): AppointmentView {
	return {
		id: BOOKED.id,
		org_id: 'org-1',
		queue_id: 'queue-1',
		assigned_agent_id: null,
		starts_at: BOOKED.starts_at,
		ends_at: BOOKED.ends_at,
		timezone: 'Europe/Berlin',
		customer_name: 'Ada Lovelace',
		customer_email: 'ada@example.com',
		customer_phone: null,
		notes: 'internal note',
		status: 'confirmed',
		ticket_id: null,
		cancelled_by: null,
		cancelled_reason: null,
		created_at: '2026-06-01T00:00:00Z',
		updated_at: '2026-06-01T00:00:00Z',
		...over
	};
}

function jsonResponse(body: unknown, status = 200, headers?: Record<string, string>): Response {
	return {
		ok: status >= 200 && status < 300,
		status,
		headers: { get: (k: string) => headers?.[k] ?? null },
		json: async () => body
	} as unknown as Response;
}

/** Flush microtasks + one macrotask so the flow's awaited fetches settle. */
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

function mountFlow(flow: AppointmentFlow): HTMLElement {
	const container = document.createElement('div');
	document.body.appendChild(container);
	flow.mount(container);
	return container;
}

const getToken = async (): Promise<string> => 'jwt-token';

afterEach(() => {
	vi.unstubAllGlobals();
	document.body.innerHTML = '';
});

describe('AppointmentFlow — booking happy path', () => {
	it('loadingSlots → slotList → form → booking → confirmed, emitting booked', async () => {
		const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
			if (url.includes('/appointments/slots')) return jsonResponse({ slots: SLOTS });
			if (url.endsWith('/public/widget/appointments') && init?.method === 'POST') {
				return jsonResponse(BOOKED, 201);
			}
			throw new Error(`unexpected fetch ${url}`);
		});
		vi.stubGlobal('fetch', fetchMock);

		const emit = vi.fn();
		const flow = new AppointmentFlow(config, {
			apiUrl: config.apiUrl,
			queueId: 'queue-1',
			getWidgetToken: getToken,
			emit
		});

		mountFlow(flow);
		expect(flow.currentState).toBe('loadingSlots');

		await tick();
		expect(flow.currentState).toBe('slotList');
		expect(fetchMock.mock.calls[0][0]).toContain('/appointments/slots');

		// Simulate the customer picking a slot, then submitting the form.
		(flow as unknown as { onSlotSelected(s: TimeSlot): void }).onSlotSelected(SLOTS[0]);
		expect(flow.currentState).toBe('form');

		await (
			flow as unknown as {
				doBook(s: TimeSlot, d: { customer_name: string; customer_email?: string }): Promise<void>;
			}
		).doBook(SLOTS[0], { customer_name: 'Ada', customer_email: 'ada@example.com' });

		expect(flow.currentState).toBe('confirmed');

		// The book POST carried the slot + the browser/booking timezone.
		const bookCall = fetchMock.mock.calls.find(
			(c) => c[0].endsWith('/public/widget/appointments') && c[1]?.method === 'POST'
		);
		const body = JSON.parse((bookCall![1] as RequestInit).body as string);
		expect(body.queue_id).toBe('queue-1');
		expect(body.starts_at).toBe(SLOTS[0].starts_at);
		expect(typeof body.timezone).toBe('string');

		expect(emit).toHaveBeenCalledWith(
			'appointment:booked',
			expect.objectContaining({ id: BOOKED.id, starts_at: BOOKED.starts_at })
		);
	});
});

describe('AppointmentFlow — slot conflict on book', () => {
	it('returns to the slot list with a "just taken" notice', async () => {
		const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
			if (url.includes('/appointments/slots')) return jsonResponse({ slots: SLOTS });
			if (url.endsWith('/public/widget/appointments') && init?.method === 'POST') {
				return jsonResponse({ detail: 'slot full' }, 409);
			}
			throw new Error(`unexpected fetch ${url}`);
		});
		vi.stubGlobal('fetch', fetchMock);

		const flow = new AppointmentFlow(config, {
			apiUrl: config.apiUrl,
			queueId: 'queue-1',
			getWidgetToken: getToken
		});
		const container = mountFlow(flow);
		await tick();

		(flow as unknown as { onSlotSelected(s: TimeSlot): void }).onSlotSelected(SLOTS[0]);
		await (
			flow as unknown as { doBook(s: TimeSlot, d: { customer_name: string }): Promise<void> }
		).doBook(SLOTS[0], { customer_name: 'Ada' });

		// Conflict re-loads slots; let the reload settle.
		await tick();
		expect(flow.currentState).toBe('slotList');
		expect(container.textContent).toContain('just taken');
	});
});

describe('AppointmentFlow — self-service manage', () => {
	it('resolves the link → manageView, then cancels within the lead', async () => {
		const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
			if (url.includes('/cancel')) return jsonResponse({}, 200);
			if (url.includes('/public/widget/appointments/') && (!init || init.method === 'GET')) {
				return jsonResponse(viewFor());
			}
			throw new Error(`unexpected fetch ${url}`);
		});
		vi.stubGlobal('fetch', fetchMock);

		const emit = vi.fn();
		const flow = new AppointmentFlow(config, {
			apiUrl: config.apiUrl,
			queueId: 'queue-1',
			getWidgetToken: getToken,
			emit
		});

		const container = document.createElement('div');
		document.body.appendChild(container);
		flow.mountManage(container, { id: BOOKED.id, accessToken: 'tok-original' });
		expect(flow.currentState).toBe('manageLoading');

		await tick();
		expect(flow.currentState).toBe('manageView');

		await (flow as unknown as { doCancel(): Promise<void> }).doCancel();
		expect(flow.currentState).toBe('manageView');
		expect(emit).toHaveBeenCalledWith('appointment:cancelled', { id: BOOKED.id });

		const getReq = fetchMock.mock.calls.find((c) => c[0].includes('?token='));
		expect(getReq![0]).toContain('token=tok-original');
	});

	it('reschedule swaps to the new id + token', async () => {
		const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
			if (url.includes('/reschedule')) return jsonResponse(BOOKED_RESCHEDULED, 201);
			if (url.includes('/appointments/slots')) return jsonResponse({ slots: SLOTS });
			if (url.includes('/public/widget/appointments/') && (!init || init.method === 'GET')) {
				return jsonResponse(viewFor());
			}
			throw new Error(`unexpected fetch ${url}`);
		});
		vi.stubGlobal('fetch', fetchMock);

		const emit = vi.fn();
		const flow = new AppointmentFlow(config, {
			apiUrl: config.apiUrl,
			queueId: 'queue-1',
			getWidgetToken: getToken,
			emit
		});
		const container = document.createElement('div');
		document.body.appendChild(container);
		flow.mountManage(container, { id: BOOKED.id, accessToken: 'tok-original' });
		await tick();

		// Re-open the picker, then reschedule onto a new slot.
		(flow as unknown as { startReschedule(): void }).startReschedule();
		await tick();
		await (flow as unknown as { doReschedule(s: TimeSlot): Promise<void> }).doReschedule(SLOTS[1]);

		expect(flow.currentState).toBe('manageView');
		expect(emit).toHaveBeenCalledWith(
			'appointment:rescheduled',
			expect.objectContaining({ id: BOOKED_RESCHEDULED.id, previous_id: BOOKED.id })
		);
		// The flow now operates on the NEW token (the old link is dead).
		const inMem = flow as unknown as { accessToken: string | null; appointmentId: string | null };
		expect(inMem.accessToken).toBe('tok-new');
		expect(inMem.appointmentId).toBe(BOOKED_RESCHEDULED.id);
	});
});

describe('AppointmentManageView — cancellation lead', () => {
	function shadowOf(v: AppointmentManageView): ShadowRoot {
		return (v as unknown as { shadow: ShadowRoot }).shadow;
	}

	it('disables + explains cancel when past the cancellation lead', () => {
		const soon = new Date(Date.now() + 30 * 60_000).toISOString(); // 30 min away
		const view = new AppointmentManageView(
			config,
			{ appointment: viewFor({ starts_at: soon }), cancellationLeadHours: 24 },
			{ onCancel: vi.fn(), onReschedule: vi.fn() }
		);
		const container = document.createElement('div');
		document.body.appendChild(container);
		view.mount(container);

		const buttons = [...shadowOf(view).querySelectorAll('button')];
		const cancelBtn = buttons.find((b) => /cancel/i.test(b.textContent ?? ''));
		expect(cancelBtn?.disabled).toBe(true);
		expect(shadowOf(view).textContent).toContain('too close');
	});

	it('enables cancel when within the cancellation lead', () => {
		const far = new Date(Date.now() + 5 * 86_400_000).toISOString(); // 5 days away
		const onCancel = vi.fn();
		const view = new AppointmentManageView(
			config,
			{ appointment: viewFor({ starts_at: far }), cancellationLeadHours: 24 },
			{ onCancel, onReschedule: vi.fn() }
		);
		const container = document.createElement('div');
		document.body.appendChild(container);
		view.mount(container);

		const buttons = [...shadowOf(view).querySelectorAll('button')];
		const cancelBtn = buttons.find((b) => /cancel/i.test(b.textContent ?? ''));
		expect(cancelBtn?.disabled).toBe(false);
		cancelBtn?.click();
		expect(onCancel).toHaveBeenCalled();
	});

	it('renders an honest non-dead-end state for an activated appointment', () => {
		const view = new AppointmentManageView(
			config,
			{ appointment: viewFor({ status: 'activated' }) },
			{ onCancel: vi.fn(), onReschedule: vi.fn() }
		);
		const container = document.createElement('div');
		document.body.appendChild(container);
		view.mount(container);
		expect(shadowOf(view).textContent).toContain('agent will connect');
	});
});

describe('entrypoint trigger — joinQueue after-hours signal', () => {
	it('surfaces afterHoursCallback only for the 422 queue_closed/callback envelope', async () => {
		const cases: Array<{ status: number; body: unknown; expect: boolean | 'ticket' }> = [
			{
				status: 200,
				body: { ticket_id: 't', ticket_number: 1, position: 1, estimated_wait_seconds: 0 },
				expect: 'ticket'
			},
			{
				status: 422,
				body: { error: 'queue_closed', after_hours_action: 'callback', queue_id: 'q-1' },
				expect: true
			},
			{
				status: 422,
				body: { error: 'working_hours', after_hours_action: 'offline_form' },
				expect: false
			},
			{ status: 500, body: {}, expect: false }
		];

		for (const c of cases) {
			const fetchMock = vi.fn().mockResolvedValue(jsonResponse(c.body, c.status));
			vi.stubGlobal('fetch', fetchMock);
			const result = await joinQueue('https://api.test.com', 'jwt', {});
			if (c.expect === 'ticket') {
				expect(result.ok).toBe(true);
			} else {
				expect(result.ok).toBe(false);
				expect(result.ok === false && result.afterHoursCallback).toBe(c.expect);
			}
			vi.unstubAllGlobals();
		}
	});

	it('parses the server manage-link shape and rejects guessed shapes', () => {
		expect(parseManageLink('https://acme.com/appointments/appt-9/manage?token=raw-tok')).toEqual({
			id: 'appt-9',
			accessToken: 'raw-tok'
		});
		// Missing token → not a usable manage context.
		expect(parseManageLink('https://acme.com/appointments/appt-9/manage')).toBeNull();
		// A non-manage path is ignored (normal booking entry).
		expect(
			parseManageLink('https://acme.com/appointments?appointment_id=appt-9&token=x')
		).toBeNull();
	});
});
