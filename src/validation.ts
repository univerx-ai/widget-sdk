import type { PublicWidgetConfig, TicketCreatedDto } from './types';
import { apiV1Url } from './apiUrl';

export type FetchConfigResult =
	| { ok: true; config: PublicWidgetConfig }
	| { ok: false; reason: 'origin' | 'inactive' | 'maintenance' | 'not_found' | 'network' };

/**
 * Fetch the public widget config. Maps server status codes to typed reasons.
 */
export async function fetchWidgetConfig(
	apiUrl: string,
	widgetKey: string
): Promise<FetchConfigResult> {
	try {
		const res = await fetch(
			`${apiV1Url(apiUrl)}/public/widgets/${encodeURIComponent(widgetKey)}/config`,
			{ method: 'GET', headers: { Accept: 'application/json' }, credentials: 'include' }
		);

		if (res.ok) {
			const config = (await res.json()) as PublicWidgetConfig;
			return { ok: true, config };
		}

		switch (res.status) {
			case 403:
				return { ok: false, reason: 'origin' };
			case 423:
				return { ok: false, reason: 'inactive' };
			case 503:
				return { ok: false, reason: 'maintenance' };
			case 404:
				return { ok: false, reason: 'not_found' };
			default:
				return { ok: false, reason: 'network' };
		}
	} catch {
		return { ok: false, reason: 'network' };
	}
}

/**
 * Initialize a widget session. Returns the bearer token on success, null otherwise.
 * The server also issues an httpOnly cookie scoped to the SSE path.
 */
export async function initWidgetSession(
	apiUrl: string,
	widgetKey: string,
	visitorId: string
): Promise<string | null> {
	try {
		const res = await fetch(`${apiV1Url(apiUrl)}/public/widgets/init`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
			credentials: 'include',
			body: JSON.stringify({
				widget_key: widgetKey,
				visitor_id: visitorId,
				page_url: window.location.href
			})
		});

		if (!res.ok) {
			console.error('Univerx widget: init session failed', res.status);
			return null;
		}

		const body = (await res.json()) as { token?: string };
		return body.token ?? null;
	} catch (err) {
		console.error('Univerx widget: init session error', err);
		return null;
	}
}

/**
 * Result of a queue-join attempt.
 *
 * The server returns HTTP 422 `{ error:"queue_closed", after_hours_action:
 * "callback", queue_id }` when the queue is closed for the day and its
 * `after_hours_action = 'callback'` (tickets.rs:193-201). This is the ONLY
 * after-hours/appointments signal that reaches the widget (the public widget
 * config exposes no `appointments_enabled` flag), so CS-13 keys the
 * "Book an appointment" entrypoint off `afterHoursCallback`.
 */
export type JoinQueueResult =
	| { ok: true; ticket: TicketCreatedDto }
	| { ok: false; afterHoursCallback: true; queueId: string }
	| { ok: false; afterHoursCallback: false };

/** Shape of the server's after-hours callback envelope. */
interface AfterHoursClosedBody {
	error?: string;
	after_hours_action?: string;
	queue_id?: string;
}

/**
 * Join the queue with the pre-call form data. Returns a discriminated result:
 * the created ticket, the after-hours-callback signal (queue closed →
 * offer appointment booking), or a plain failure.
 */
export async function joinQueue(
	apiUrl: string,
	token: string,
	formData: Record<string, unknown>
): Promise<JoinQueueResult> {
	try {
		const res = await fetch(`${apiV1Url(apiUrl)}/public/widget/queue/join`, {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				Accept: 'application/json',
				Authorization: `Bearer ${token}`
			},
			credentials: 'include',
			body: JSON.stringify({ video_consent: true, precall_form_data: formData })
		});

		if (res.ok) {
			const ticket = (await res.json()) as TicketCreatedDto;
			return { ok: true, ticket };
		}

		// After-hours callback: queue closed with `after_hours_action='callback'`.
		if (res.status === 422) {
			const body = (await res.json().catch(() => null)) as AfterHoursClosedBody | null;
			if (body?.after_hours_action === 'callback' && body.queue_id) {
				return { ok: false, afterHoursCallback: true, queueId: body.queue_id };
			}
			return { ok: false, afterHoursCallback: false };
		}

		console.error('Univerx widget: join queue failed', res.status);
		return { ok: false, afterHoursCallback: false };
	} catch (err) {
		console.error('Univerx widget: join queue error', err);
		return { ok: false, afterHoursCallback: false };
	}
}

/**
 * Cancel a queued ticket. Best-effort — failures are swallowed.
 */
export async function cancelTicket(apiUrl: string, token: string, ticketId: string): Promise<void> {
	try {
		await fetch(
			`${apiV1Url(apiUrl)}/public/widget/queue/cancel?ticket_id=${encodeURIComponent(ticketId)}`,
			{
				method: 'POST',
				headers: { Authorization: `Bearer ${token}` },
				credentials: 'include'
			}
		);
	} catch {
		// best-effort; ignore failures
	}
}
