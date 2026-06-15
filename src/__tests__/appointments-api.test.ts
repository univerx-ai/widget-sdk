import { describe, it, expect, vi, afterEach } from 'vitest';
import {
	listSlots,
	bookAppointment,
	getAppointment,
	cancelAppointment,
	rescheduleAppointment,
	AppointmentError
} from '../appointments/api';
import type { AppointmentBooked, AppointmentView, TimeSlot } from '../appointments/types';

const JWT = 'header.payload.sig';
const ACCESS_TOKEN = 'raw-access-token-xyz';
const API = 'https://api.test.com';

const SLOTS: TimeSlot[] = [
	{ starts_at: '2026-06-10T09:00:00Z', ends_at: '2026-06-10T09:30:00Z', available_capacity: 2 },
	{ starts_at: '2026-06-10T10:00:00Z', ends_at: '2026-06-10T10:30:00Z', available_capacity: 1 }
];

const BOOKED: AppointmentBooked = {
	id: 'aaaaaaaa-1111-2222-3333-444444444444',
	starts_at: '2026-06-10T09:00:00Z',
	ends_at: '2026-06-10T09:30:00Z',
	status: 'confirmed',
	access_token: ACCESS_TOKEN
};

const VIEW: AppointmentView = {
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
	updated_at: '2026-06-01T00:00:00Z'
};

function jsonResponse(body: unknown, status = 200, headers?: Record<string, string>): Response {
	return {
		ok: status >= 200 && status < 300,
		status,
		headers: { get: (k: string) => headers?.[k] ?? null },
		json: async () => body
	} as unknown as Response;
}

function lastCall(fetchMock: ReturnType<typeof vi.fn>): [string, RequestInit] {
	const calls = fetchMock.mock.calls;
	return calls[calls.length - 1] as [string, RequestInit];
}

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('listSlots', () => {
	it('GETs the slots endpoint with the widget JWT and parses slots', async () => {
		const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ slots: SLOTS }));
		vi.stubGlobal('fetch', fetchMock);

		const out = await listSlots(API, JWT, {
			queue_id: 'queue-1',
			from: '2026-06-10',
			to: '2026-06-11'
		});
		expect(out).toEqual(SLOTS);

		const [url, init] = lastCall(fetchMock);
		expect(url).toBe(
			'https://api.test.com/api/v1/public/widget/appointments/slots?queue_id=queue-1&date_from=2026-06-10&date_to=2026-06-11'
		);
		expect(init.method).toBe('GET');
		expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${JWT}`);
	});

	it('includes agent_id only when provided', async () => {
		const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ slots: [] }));
		vi.stubGlobal('fetch', fetchMock);
		await listSlots(API, JWT, {
			queue_id: 'q',
			from: '2026-06-10',
			to: '2026-06-10',
			agent_id: 'agent-9'
		});
		const [url] = lastCall(fetchMock);
		expect(url).toContain('agent_id=agent-9');
	});
});

describe('bookAppointment', () => {
	it('POSTs the booking body with the JWT and returns the access_token', async () => {
		const fetchMock = vi.fn().mockResolvedValue(jsonResponse(BOOKED, 201));
		vi.stubGlobal('fetch', fetchMock);

		const out = await bookAppointment(API, JWT, {
			queue_id: 'queue-1',
			starts_at: '2026-06-10T09:00:00Z',
			timezone: 'Europe/Berlin',
			customer_name: 'Ada',
			customer_email: 'ada@example.com'
		});
		expect(out.access_token).toBe(ACCESS_TOKEN);
		expect(out.id).toBe(BOOKED.id);

		const [url, init] = lastCall(fetchMock);
		expect(url).toBe('https://api.test.com/api/v1/public/widget/appointments');
		expect(init.method).toBe('POST');
		expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${JWT}`);
		const body = JSON.parse(init.body as string) as { queue_id: string; timezone: string };
		expect(body.queue_id).toBe('queue-1');
		expect(body.timezone).toBe('Europe/Berlin');
	});
});

describe('getAppointment', () => {
	it('GETs with the access token in the ?token= query param (no Bearer)', async () => {
		const fetchMock = vi.fn().mockResolvedValue(jsonResponse(VIEW));
		vi.stubGlobal('fetch', fetchMock);

		const out = await getAppointment(API, ACCESS_TOKEN, VIEW.id);
		expect(out).toEqual(VIEW);

		const [url, init] = lastCall(fetchMock);
		expect(url).toBe(
			`https://api.test.com/api/v1/public/widget/appointments/${VIEW.id}?token=${ACCESS_TOKEN}`
		);
		expect(init.method).toBe('GET');
		expect((init.headers as Record<string, string>).Authorization).toBeUndefined();
	});
});

describe('cancelAppointment', () => {
	it('POSTs to the cancel path with the token query param and resolves void', async () => {
		const fetchMock = vi.fn().mockResolvedValue(jsonResponse({}, 200));
		vi.stubGlobal('fetch', fetchMock);

		await expect(cancelAppointment(API, ACCESS_TOKEN, VIEW.id)).resolves.toBeUndefined();

		const [url, init] = lastCall(fetchMock);
		expect(url).toBe(
			`https://api.test.com/api/v1/public/widget/appointments/${VIEW.id}/cancel?token=${ACCESS_TOKEN}`
		);
		expect(init.method).toBe('POST');
	});
});

describe('rescheduleAppointment', () => {
	it('POSTs starts_at and returns a NEW id + NEW access_token', async () => {
		const rebooked: AppointmentBooked = {
			...BOOKED,
			id: 'bbbbbbbb-5555-6666-7777-888888888888',
			access_token: 'new-access-token'
		};
		const fetchMock = vi.fn().mockResolvedValue(jsonResponse(rebooked, 201));
		vi.stubGlobal('fetch', fetchMock);

		const out = await rescheduleAppointment(API, ACCESS_TOKEN, VIEW.id, '2026-06-11T11:00:00Z');
		expect(out.id).toBe(rebooked.id);
		expect(out.access_token).toBe('new-access-token');

		const [url, init] = lastCall(fetchMock);
		expect(url).toBe(
			`https://api.test.com/api/v1/public/widget/appointments/${VIEW.id}/reschedule?token=${ACCESS_TOKEN}`
		);
		const body = JSON.parse(init.body as string) as { starts_at: string };
		expect(body.starts_at).toBe('2026-06-11T11:00:00Z');
	});
});

describe('error mapping', () => {
	it('maps 422 errors[].code to the typed validation code', async () => {
		vi.stubGlobal(
			'fetch',
			vi
				.fn()
				.mockResolvedValue(
					jsonResponse({ errors: [{ code: 'lead_time_violation' }], detail: 'too soon' }, 422)
				)
		);
		const err = await bookAppointment(API, JWT, {
			queue_id: 'q',
			starts_at: 'x',
			timezone: 'UTC',
			customer_name: 'A',
			customer_email: 'a@b.c'
		}).catch((e: unknown) => e);
		expect(err).toBeInstanceOf(AppointmentError);
		expect((err as AppointmentError).code).toBe('lead_time_violation');
		expect((err as AppointmentError).status).toBe(422);
	});

	it('falls back to "validation" for a 422 with no recognised code', async () => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ errors: [] }, 422)));
		const err = await cancelAppointment(API, ACCESS_TOKEN, VIEW.id).catch((e: unknown) => e);
		expect((err as AppointmentError).code).toBe('validation');
	});

	it('maps 409 to conflict', async () => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ detail: 'full' }, 409)));
		const err = await bookAppointment(API, JWT, {
			queue_id: 'q',
			starts_at: 'x',
			timezone: 'UTC',
			customer_name: 'A',
			customer_phone: '+4915123456789'
		}).catch((e: unknown) => e);
		expect((err as AppointmentError).code).toBe('conflict');
	});

	it('maps 401 to token_invalid', async () => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({}, 401)));
		const err = await getAppointment(API, ACCESS_TOKEN, VIEW.id).catch((e: unknown) => e);
		expect((err as AppointmentError).code).toBe('token_invalid');
	});

	it('maps 429 to rate_limited and parses Retry-After seconds', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue(jsonResponse({}, 429, { 'Retry-After': '12' }))
		);
		const err = await listSlots(API, JWT, { queue_id: 'q', from: 'a', to: 'b' }).catch(
			(e: unknown) => e
		);
		expect((err as AppointmentError).code).toBe('rate_limited');
		expect((err as AppointmentError).retryAfterMs).toBe(12000);
	});

	it('wraps a fetch throw as a network error', async () => {
		vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('boom')));
		const err = await listSlots(API, JWT, { queue_id: 'q', from: 'a', to: 'b' }).catch(
			(e: unknown) => e
		);
		expect(err).toBeInstanceOf(AppointmentError);
		expect((err as AppointmentError).code).toBe('network');
	});
});
