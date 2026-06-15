// CS-16 §2 — Integration test for the customer appointment flow.
//
// Unlike `appointment-flow.test.ts` (which pokes private methods to assert a
// single transition at a time), this suite drives the WHOLE `AppointmentFlow`
// state machine through the REAL sub-component DOM (`AppointmentSlotPicker`,
// `AppointmentBookingForm`, `AppointmentConfirmation`, `AppointmentManageView`)
// against a mocked `fetch`. A customer's clicks/inputs flow through the real
// component callbacks → the real CS-11 api client → the mock server, so the
// wiring between the four layers is exercised end to end:
//
//   book:    loadSlots → click time → fill form → submit → confirmed
//   manage:  resolve link → manageView → cancel (within / past lead) → reschedule
//   errors:  slot_full on book → back to the list; expired token on manage
//
// Plus the CS-18 token-secrecy guarantees: the per-appointment access token is
// NEVER written to storage and NEVER appears in a logged URL.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { AppointmentFlow } from '../services/AppointmentFlow';
import {
	parseManageLink,
	stripTokenFromHistory,
	installNoReferrerMeta
} from '../appointments/manageLink';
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

// Two slots on the SAME calendar day so the picker auto-selects the first day
// and renders the time buttons immediately (no day click needed).
const SLOTS: TimeSlot[] = [
	{ starts_at: '2026-06-10T09:00:00Z', ends_at: '2026-06-10T09:30:00Z', available_capacity: 2 },
	{ starts_at: '2026-06-10T10:00:00Z', ends_at: '2026-06-10T10:30:00Z', available_capacity: 1 }
];

const ACCESS_TOKEN = 'tok-secret-original';
const NEW_ACCESS_TOKEN = 'tok-secret-rescheduled';

const BOOKED: AppointmentBooked = {
	id: 'aaaaaaaa-1111-2222-3333-444444444444',
	starts_at: '2026-06-10T09:00:00Z',
	ends_at: '2026-06-10T09:30:00Z',
	status: 'confirmed',
	access_token: ACCESS_TOKEN
};

const BOOKED_RESCHEDULED: AppointmentBooked = {
	id: 'bbbbbbbb-5555-6666-7777-888888888888',
	starts_at: '2026-06-11T10:00:00Z',
	ends_at: '2026-06-11T10:30:00Z',
	status: 'confirmed',
	access_token: NEW_ACCESS_TOKEN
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

const getToken = async (): Promise<string> => 'jwt-token';

// --- Reaching into the flow's real sub-components (closed Shadow DOM) --------

interface FlowInternals {
	picker: { shadow: ShadowRoot } | null;
	form: { shadow: ShadowRoot } | null;
	confirmation: { shadow: ShadowRoot } | null;
	manageView: { shadow: ShadowRoot } | null;
	accessToken: string | null;
	appointmentId: string | null;
}

function internals(flow: AppointmentFlow): FlowInternals {
	return flow as unknown as FlowInternals;
}

function clickFirstAvailableTime(shadow: ShadowRoot): void {
	const times = [...shadow.querySelectorAll<HTMLButtonElement>('.ux-time')];
	const free = times.find((b) => !b.disabled);
	if (!free) throw new Error('no available time button rendered');
	free.click();
}

function fillField(shadow: ShadowRoot, key: string, value: string): void {
	const el = shadow.querySelector<HTMLInputElement | HTMLTextAreaElement>(`#ux-appt-${key}`);
	if (!el) throw new Error(`form field ${key} not found`);
	el.value = value;
	el.dispatchEvent(new Event('input'));
}

function submitForm(shadow: ShadowRoot): void {
	shadow
		.querySelector('form')
		?.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
}

function findButtonByText(shadow: ShadowRoot, re: RegExp): HTMLButtonElement | undefined {
	return [...shadow.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
		re.test(b.textContent ?? '')
	);
}

function mountIn(): HTMLElement {
	const container = document.createElement('div');
	document.body.appendChild(container);
	return container;
}

// --- Token-secrecy spies ----------------------------------------------------

function collectConsoleArgs(): { args: string[]; restore: () => void } {
	const args: string[] = [];
	const methods = ['log', 'info', 'warn', 'error', 'debug'] as const;
	const spies = methods.map((m) =>
		vi.spyOn(console, m).mockImplementation((...a: unknown[]) => {
			args.push(a.map((x) => String(x)).join(' '));
		})
	);
	return { args, restore: () => spies.forEach((s) => s.mockRestore()) };
}

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	document.body.innerHTML = '';
});

describe('AppointmentFlow integration — book via real component DOM', () => {
	it('loadSlots → click time → fill form → submit → confirmed, with the token in memory only', async () => {
		const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
			if (url.includes('/appointments/slots')) return jsonResponse({ slots: SLOTS });
			if (url.endsWith('/public/widget/appointments') && init?.method === 'POST') {
				return jsonResponse(BOOKED, 201);
			}
			throw new Error(`unexpected fetch ${url}`);
		});
		vi.stubGlobal('fetch', fetchMock);

		const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');
		const console = collectConsoleArgs();

		const emit = vi.fn();
		const flow = new AppointmentFlow(config, {
			apiUrl: config.apiUrl,
			queueId: 'queue-1',
			getWidgetToken: getToken,
			emit
		});

		const container = mountIn();
		flow.mount(container);
		expect(flow.currentState).toBe('loadingSlots');

		// Slots resolve → the picker renders real time buttons.
		await tick();
		expect(flow.currentState).toBe('slotList');
		const pickerShadow = internals(flow).picker?.shadow;
		expect(pickerShadow).toBeTruthy();

		// Customer clicks an available time → the real onSelect drives us to the form.
		clickFirstAvailableTime(pickerShadow!);
		expect(flow.currentState).toBe('form');

		// Fill the real form and submit → the real onSubmit calls bookAppointment.
		const formShadow = internals(flow).form!.shadow;
		fillField(formShadow, 'customer_name', '  Ada Lovelace  ');
		fillField(formShadow, 'customer_email', 'ada@example.com');
		submitForm(formShadow);
		await tick();

		// Landed on the confirmation screen.
		expect(flow.currentState).toBe('confirmed');
		const confirmShadow = internals(flow).confirmation!.shadow;
		expect(confirmShadow.querySelector('.ux-confirm-title')?.textContent).toContain('confirmed');

		// The book POST carried the chosen slot + booking timezone + trimmed name.
		const bookCall = fetchMock.mock.calls.find(
			(c) => c[0].endsWith('/public/widget/appointments') && c[1]?.method === 'POST'
		);
		const body = JSON.parse((bookCall![1] as RequestInit).body as string);
		expect(body.queue_id).toBe('queue-1');
		expect(body.starts_at).toBe(SLOTS[0].starts_at);
		expect(body.customer_name).toBe('Ada Lovelace');
		expect(typeof body.timezone).toBe('string');

		// The access token is held in memory and never leaves via the booked event.
		expect(internals(flow).accessToken).toBe(ACCESS_TOKEN);
		const bookedEvent = emit.mock.calls.find((c) => c[0] === 'appointment:booked');
		expect(bookedEvent).toBeTruthy();
		expect(bookedEvent![1]).not.toHaveProperty('access_token');
		expect(JSON.stringify(bookedEvent![1])).not.toContain(ACCESS_TOKEN);

		// Token secrecy: never written to storage, never logged in any URL.
		expect(setItemSpy.mock.calls.every(([, v]) => !String(v).includes(ACCESS_TOKEN))).toBe(true);
		expect(console.args.some((line) => line.includes(ACCESS_TOKEN))).toBe(false);
		expect(console.args.some((line) => line.includes('?token='))).toBe(false);
		console.restore();
	});

	it('a slot_full (409) on book returns to the slot list with a "just taken" notice', async () => {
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
		const container = mountIn();
		flow.mount(container);
		await tick();

		clickFirstAvailableTime(internals(flow).picker!.shadow);
		const formShadow = internals(flow).form!.shadow;
		fillField(formShadow, 'customer_name', 'Ada');
		fillField(formShadow, 'customer_email', 'ada@example.com');
		submitForm(formShadow);
		await tick();
		// Conflict re-loads the slot list; let the reload settle.
		await tick();

		expect(flow.currentState).toBe('slotList');
		expect(container.textContent).toContain('just taken');
	});
});

describe('AppointmentFlow integration — self-service manage', () => {
	it('resolves a manage link (id + token in URL) → manageView → cancels within lead', async () => {
		const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
			if (url.includes('/cancel')) return jsonResponse({}, 200);
			if (url.includes('/public/widget/appointments/') && (!init || init.method === 'GET')) {
				// Far-future start so a 24h cancellation lead is satisfied.
				return jsonResponse(viewFor({ starts_at: '2099-01-01T09:00:00Z' }));
			}
			throw new Error(`unexpected fetch ${url}`);
		});
		vi.stubGlobal('fetch', fetchMock);

		const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');
		const console = collectConsoleArgs();
		const emit = vi.fn();

		const flow = new AppointmentFlow(config, {
			apiUrl: config.apiUrl,
			queueId: 'queue-1',
			getWidgetToken: getToken,
			cancellationLeadHours: 24,
			emit
		});

		// Resolve the canonical server manage-link shape from a URL.
		const ctx = parseManageLink(
			`https://acme.com/appointments/${BOOKED.id}/manage?token=${ACCESS_TOKEN}`
		);
		expect(ctx).toEqual({ id: BOOKED.id, accessToken: ACCESS_TOKEN });

		const container = mountIn();
		flow.mountManage(container, ctx!);
		expect(flow.currentState).toBe('manageLoading');
		await tick();
		expect(flow.currentState).toBe('manageView');

		// The detail GET carried the token as the ?token= query param.
		const getReq = fetchMock.mock.calls.find((c) => c[0].includes('?token='));
		expect(getReq![0]).toContain(`token=${ACCESS_TOKEN}`);

		// Cancel is enabled (within the lead) — click the real button.
		const manageShadow = internals(flow).manageView!.shadow;
		const cancelBtn = findButtonByText(manageShadow, /cancel/i);
		expect(cancelBtn?.disabled).toBe(false);
		cancelBtn!.click();
		await tick();

		expect(flow.currentState).toBe('manageView');
		expect(emit).toHaveBeenCalledWith('appointment:cancelled', { id: BOOKED.id });

		// Token secrecy holds across the manage path too.
		expect(setItemSpy.mock.calls.every(([, v]) => !String(v).includes(ACCESS_TOKEN))).toBe(true);
		expect(console.args.some((line) => line.includes(ACCESS_TOKEN))).toBe(false);
		console.restore();
	});

	it('disables + explains cancel when past the cancellation lead', async () => {
		const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
			if (url.includes('/public/widget/appointments/') && (!init || init.method === 'GET')) {
				// Starts 30 min from now — inside a 24h cancellation lead.
				const soon = new Date(Date.now() + 30 * 60_000).toISOString();
				return jsonResponse(viewFor({ starts_at: soon }));
			}
			throw new Error(`unexpected fetch ${url}`);
		});
		vi.stubGlobal('fetch', fetchMock);

		const flow = new AppointmentFlow(config, {
			apiUrl: config.apiUrl,
			queueId: 'queue-1',
			getWidgetToken: getToken,
			cancellationLeadHours: 24
		});
		const container = mountIn();
		flow.mountManage(container, { id: BOOKED.id, accessToken: ACCESS_TOKEN });
		await tick();

		const manageShadow = internals(flow).manageView!.shadow;
		const cancelBtn = findButtonByText(manageShadow, /cancel/i);
		expect(cancelBtn?.disabled).toBe(true);
		expect(manageShadow.textContent).toContain('too close');
	});

	it('reschedule re-opens the picker and calls rescheduleAppointment (new id + token swap)', async () => {
		const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
			if (url.includes('/reschedule')) return jsonResponse(BOOKED_RESCHEDULED, 201);
			if (url.includes('/appointments/slots')) return jsonResponse({ slots: SLOTS });
			if (url.includes('/public/widget/appointments/') && (!init || init.method === 'GET')) {
				return jsonResponse(viewFor({ starts_at: '2099-01-01T09:00:00Z' }));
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
		const container = mountIn();
		flow.mountManage(container, { id: BOOKED.id, accessToken: ACCESS_TOKEN });
		await tick();

		// Click "Reschedule" → the picker re-opens.
		findButtonByText(internals(flow).manageView!.shadow, /reschedule/i)!.click();
		await tick();
		expect(flow.currentState).toBe('slotList');

		// Pick a new time → rescheduleAppointment runs, swapping id + token.
		clickFirstAvailableTime(internals(flow).picker!.shadow);
		await tick();

		expect(flow.currentState).toBe('manageView');
		const reReq = fetchMock.mock.calls.find((c) => c[0].includes('/reschedule'));
		expect(reReq![0]).toContain(`token=${ACCESS_TOKEN}`);
		expect(emit).toHaveBeenCalledWith(
			'appointment:rescheduled',
			expect.objectContaining({ id: BOOKED_RESCHEDULED.id, previous_id: BOOKED.id })
		);
		// The in-memory identity is now the NEW id + NEW token (old link is dead).
		expect(internals(flow).appointmentId).toBe(BOOKED_RESCHEDULED.id);
		expect(internals(flow).accessToken).toBe(NEW_ACCESS_TOKEN);
	});

	it('surfaces the expired-link message when manage GET returns 401', async () => {
		const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
			if (url.includes('/public/widget/appointments/') && (!init || init.method === 'GET')) {
				return jsonResponse({ detail: 'token expired' }, 401);
			}
			throw new Error(`unexpected fetch ${url}`);
		});
		vi.stubGlobal('fetch', fetchMock);

		const flow = new AppointmentFlow(config, {
			apiUrl: config.apiUrl,
			queueId: 'queue-1',
			getWidgetToken: getToken
		});
		const container = mountIn();
		flow.mountManage(container, { id: BOOKED.id, accessToken: 'tok-expired' });
		await tick();

		expect(flow.currentState).toBe('error');
		expect(container.textContent?.toLowerCase()).toContain('expired');
	});
});

describe('manage-link token mitigations (CS-13 §3 / CS-18)', () => {
	beforeEach(() => {
		document.head.innerHTML = '';
	});

	it('strips ?token= from the URL via history.replaceState, keeping other params', () => {
		const replaceState = vi.fn();
		const original = window.history.replaceState;
		window.history.replaceState = replaceState as unknown as History['replaceState'];
		const setHref = (href: string): void => {
			Object.defineProperty(window, 'location', {
				configurable: true,
				value: new URL(href) as unknown as Location
			});
		};
		try {
			setHref('https://acme.com/appointments/appt-9/manage?token=raw-secret&ref=email');
			stripTokenFromHistory();
			expect(replaceState).toHaveBeenCalledTimes(1);
			const next = replaceState.mock.calls[0][2] as string;
			expect(next).not.toContain('token=');
			expect(next).not.toContain('raw-secret');
			expect(next).toContain('ref=email');
		} finally {
			window.history.replaceState = original;
		}
	});

	it('injects a no-referrer meta tag once', () => {
		installNoReferrerMeta();
		installNoReferrerMeta();
		const metas = document.head.querySelectorAll('meta[name="referrer"]');
		expect(metas).toHaveLength(1);
		expect(metas[0].getAttribute('content')).toBe('no-referrer');
	});

	it('rejects a guessed (non-canonical) manage-link shape', () => {
		expect(
			parseManageLink('https://acme.com/appointments?appointment_id=appt-9&token=x')
		).toBeNull();
		expect(parseManageLink('https://acme.com/appointments/appt-9/manage')).toBeNull();
	});
});
