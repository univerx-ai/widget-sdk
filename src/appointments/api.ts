// Customer-side appointment booking API client.
//
// Wraps the five public widget appointment endpoints (CS-02 / spec 10c §6):
//   GET  /public/widget/appointments/slots      (widget JWT)
//   POST /public/widget/appointments            (widget JWT)        -> book
//   GET  /public/widget/appointments/{id}?token  (access token)
//   POST /public/widget/appointments/{id}/cancel?token     (access token)
//   POST /public/widget/appointments/{id}/reschedule?token (access token)
//
// Two auth surfaces:
//   - `listSlots` + `bookAppointment` send the widget session JWT as
//     `Authorization: Bearer <jwt>` — exactly how `validation.ts#joinQueue`
//     authenticates today.
//   - `getAppointment` / `cancelAppointment` / `rescheduleAppointment` send the
//     raw per-appointment `access_token` as the `?token=<raw>` QUERY PARAMETER.
//     This is the server contract (widget_appointments.rs:109-110), not a
//     choice — the manage-link emailed to customers carries no widget JWT.
//
// ACCESS-TOKEN SECRECY (CS-03 §7 / CS-18): the token rides in the URL by
// design, so secrecy is about MITIGATION, not avoidance:
//   * never `console.log` a built URL or the token,
//   * keep it out of analytics/error breadcrumbs,
//   * the manage page sets `Referrer-Policy: no-referrer` and strips the token
//     from `window.history` after read (CS-13).
// This module never logs URLs and never persists the token.
//
// Standalone: imports only the SDK's own `apiUrl` helper. No `$lib/*`.

import { apiV1Url } from '../apiUrl';
import type {
	AppointmentBooked,
	AppointmentView,
	BookAppointmentInput,
	SlotsParams,
	TimeSlot
} from './types';

/**
 * Typed error codes for appointment booking failures. Mirrors CS-05's split
 * (kept as a LOCAL copy — no cross-import from the app):
 *   - 422 validation failures carry a machine code in `problem.errors[].code`.
 *   - 409 / 401 / 429 carry NO stable code; we fall back to HTTP status.
 *     409 (slot-full vs agent-conflict) is indistinguishable; 401 (token
 *     invalid vs expired) is indistinguishable — single copy per status.
 */
export type AppointmentErrorCode =
	// 422 validation codes (problem.errors[].code)
	| 'lead_time_violation'
	| 'horizon_violation'
	| 'working_hours_violation'
	| 'holiday_violation'
	| 'cancellation_lead_violation'
	| 'agent_not_assigned'
	// status-derived
	| 'conflict' // 409 — slot full or agent conflict (indistinguishable)
	| 'token_invalid' // 401 — access token invalid or expired (indistinguishable)
	| 'rate_limited' // 429 — book 5/min, slots 30/min; see `retryAfterMs`
	| 'not_found' // 404
	| 'validation' // 422 with no recognised errors[].code
	| 'server' // 5xx and other unmapped statuses
	| 'network'; // fetch threw / aborted / unparseable

/** The 422 validation codes, as a runtime set for mapping. */
const VALIDATION_CODES: ReadonlySet<string> = new Set([
	'lead_time_violation',
	'horizon_violation',
	'working_hours_violation',
	'holiday_violation',
	'cancellation_lead_violation',
	'agent_not_assigned'
]);

/**
 * Thrown by every wrapper on failure. Carries a typed `code`, the HTTP
 * `status` (when there was a response), and `retryAfterMs` for 429s.
 */
export class AppointmentError extends Error {
	readonly code: AppointmentErrorCode;
	readonly status?: number;
	readonly retryAfterMs?: number;

	constructor(code: AppointmentErrorCode, message: string, status?: number, retryAfterMs?: number) {
		super(message);
		this.name = 'AppointmentError';
		this.code = code;
		this.status = status;
		this.retryAfterMs = retryAfterMs;
	}
}

/** RFC 7807 problem body. 422 validation failures populate `errors[].code`. */
interface ProblemDetails {
	type?: string;
	title?: string;
	status?: number;
	detail?: string;
	code?: string;
	errors?: Array<{ code?: string; field?: string; message?: string }>;
}

/** First recognised validation code in `problem.errors[]`, if any. */
function firstValidationCode(problem: ProblemDetails | null): AppointmentErrorCode | null {
	for (const entry of problem?.errors ?? []) {
		if (entry.code && VALIDATION_CODES.has(entry.code)) {
			return entry.code as AppointmentErrorCode;
		}
	}
	return null;
}

/** Parse `Retry-After` (seconds, or HTTP-date) into milliseconds. */
function parseRetryAfter(res: Response): number | undefined {
	const raw = res.headers?.get?.('Retry-After');
	if (!raw) return undefined;
	const seconds = Number(raw);
	if (Number.isFinite(seconds)) return Math.max(0, seconds) * 1000;
	const when = Date.parse(raw);
	return Number.isNaN(when) ? undefined : Math.max(0, when - Date.now());
}

/**
 * Read a non-OK response and throw the appropriate `AppointmentError`. Never
 * logs the URL or token. The response body is best-effort JSON.
 */
async function throwForResponse(res: Response): Promise<never> {
	let problem: ProblemDetails | null = null;
	try {
		problem = (await res.json()) as ProblemDetails;
	} catch {
		problem = null;
	}
	const detail = problem?.detail ?? problem?.title ?? `Request failed (${res.status})`;

	if (res.status === 422) {
		const code = firstValidationCode(problem);
		throw new AppointmentError(code ?? 'validation', detail, 422);
	}
	if (res.status === 409) throw new AppointmentError('conflict', detail, 409);
	if (res.status === 401 || res.status === 403) {
		throw new AppointmentError('token_invalid', detail, res.status);
	}
	if (res.status === 404) throw new AppointmentError('not_found', detail, 404);
	if (res.status === 429) {
		throw new AppointmentError('rate_limited', detail, 429, parseRetryAfter(res));
	}
	throw new AppointmentError('server', detail, res.status);
}

/** Wrap a fetch call so thrown network/abort errors become `AppointmentError`. */
async function doFetch(url: string, init: RequestInit): Promise<Response> {
	try {
		return await fetch(url, init);
	} catch (err) {
		// Deliberately does NOT include the URL (carries the access token).
		throw new AppointmentError('network', `Appointment request failed: ${String(err)}`);
	}
}

function jwtHeaders(widgetToken: string, withBody: boolean): HeadersInit {
	const headers: Record<string, string> = {
		Accept: 'application/json',
		Authorization: `Bearer ${widgetToken}`
	};
	if (withBody) headers['Content-Type'] = 'application/json';
	return headers;
}

// ---------------------------------------------------------------------------
// Widget-JWT endpoints
// ---------------------------------------------------------------------------

/**
 * List available appointment slots for a queue over a calendar date range.
 * Authenticated with the widget session JWT. Returns the bare UTC instants the
 * server offers (already accounting for working hours, holidays, lead time,
 * horizon, buffer, and capacity — the widget does not re-implement any of it).
 */
export async function listSlots(
	apiUrl: string,
	widgetToken: string,
	params: SlotsParams,
	signal?: AbortSignal
): Promise<TimeSlot[]> {
	const qs = new URLSearchParams({
		queue_id: params.queue_id,
		date_from: params.from,
		date_to: params.to
	});
	if (params.agent_id) qs.set('agent_id', params.agent_id);

	const res = await doFetch(`${apiV1Url(apiUrl)}/public/widget/appointments/slots?${qs}`, {
		method: 'GET',
		headers: jwtHeaders(widgetToken, false),
		signal
	});
	if (!res.ok) await throwForResponse(res);
	const body = (await res.json()) as { slots: TimeSlot[] };
	return body.slots;
}

/**
 * Book an appointment. Authenticated with the widget session JWT. Returns the
 * booked appointment INCLUDING the raw `access_token` — the customer's only
 * self-service credential. The caller surfaces it exactly once (CS-12/13 store
 * it in-memory + optionally in a manage link; never long-term localStorage).
 */
export async function bookAppointment(
	apiUrl: string,
	widgetToken: string,
	input: BookAppointmentInput,
	signal?: AbortSignal
): Promise<AppointmentBooked> {
	const res = await doFetch(`${apiV1Url(apiUrl)}/public/widget/appointments`, {
		method: 'POST',
		headers: jwtHeaders(widgetToken, true),
		body: JSON.stringify(input),
		signal
	});
	if (!res.ok) await throwForResponse(res);
	return (await res.json()) as AppointmentBooked;
}

// ---------------------------------------------------------------------------
// Access-token (self-service) endpoints — token in `?token=` query param
// ---------------------------------------------------------------------------

function selfServiceUrl(apiUrl: string, id: string, accessToken: string, suffix = ''): string {
	const base = `${apiV1Url(apiUrl)}/public/widget/appointments/${encodeURIComponent(id)}${suffix}`;
	return `${base}?token=${encodeURIComponent(accessToken)}`;
}

/**
 * Fetch the customer's own appointment by id + access token.
 *
 * Returns the FULL `AppointmentDetailDto` — including internal `org_id`,
 * `ticket_id`, `assigned_agent_id`, and `notes` (CS-02 finding #6). CS-12/13
 * must render only the customer-safe fields (see `CUSTOMER_SAFE_FIELDS`).
 */
export async function getAppointment(
	apiUrl: string,
	accessToken: string,
	id: string,
	signal?: AbortSignal
): Promise<AppointmentView> {
	const res = await doFetch(selfServiceUrl(apiUrl, id, accessToken), {
		method: 'GET',
		headers: { Accept: 'application/json' },
		signal
	});
	if (!res.ok) await throwForResponse(res);
	return (await res.json()) as AppointmentView;
}

/**
 * Cancel the customer's own appointment. Server returns `200` with an EMPTY
 * body (no row), so we resolve `void`. Only allowed within
 * `cancellation_lead_hours` — otherwise 422 `cancellation_lead_violation`.
 */
export async function cancelAppointment(
	apiUrl: string,
	accessToken: string,
	id: string,
	signal?: AbortSignal
): Promise<void> {
	const res = await doFetch(selfServiceUrl(apiUrl, id, accessToken, '/cancel'), {
		method: 'POST',
		headers: { Accept: 'application/json' },
		signal
	});
	if (!res.ok) await throwForResponse(res);
}

/**
 * Reschedule the customer's own appointment to a new start instant.
 *
 * This is a CANCEL-AND-REBOOK: the server cancels the original and books a
 * fresh row, returning `201 AppointmentBookedDto` with a NEW `id` and a NEW
 * `access_token` (CS-02 finding #2). The OLD token is dead afterwards — CS-13
 * must swap the in-memory token/id and rebuild the manage link from the result.
 */
export async function rescheduleAppointment(
	apiUrl: string,
	accessToken: string,
	id: string,
	startsAt: string,
	signal?: AbortSignal
): Promise<AppointmentBooked> {
	const res = await doFetch(selfServiceUrl(apiUrl, id, accessToken, '/reschedule'), {
		method: 'POST',
		headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
		body: JSON.stringify({ starts_at: startsAt }),
		signal
	});
	if (!res.ok) await throwForResponse(res);
	return (await res.json()) as AppointmentBooked;
}
