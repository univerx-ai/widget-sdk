// Customer appointment booking flow orchestrator (CS-13 §1/§3).
//
// A framework-free state machine (mirrors the structure of the other widget
// services) that wires the CS-11 api (`listSlots` / `bookAppointment` /
// `getAppointment` / `cancelAppointment` / `rescheduleAppointment`) to the
// CS-12 components (`AppointmentSlotPicker`, `AppointmentBookingForm`,
// `AppointmentConfirmation`) plus the CS-13 `AppointmentManageView`.
//
// States (CS-03 §7):
//   booking:  idle → loadingSlots → slotList → form → booking → confirmed
//   manage:   manage → manageLoading → manageView → (cancelling | rescheduling)
//             → manageView
//   plus error states that always lead somewhere actionable (AC#6).
//
// TIMEZONE (CS-03 §3/§7): `TimeSlot` carries no zone and nothing pre-booking
// tells the widget the queue zone, so the customer books/sees times in their
// browser IANA zone (fallback "UTC"); the SAME zone is sent as the booking
// `timezone` and used to render everything.
//
// ACCESS TOKEN (CS-03 §7 / CS-18): the per-appointment access token lives in
// memory only — never localStorage. Reschedule returns a NEW id + NEW token;
// on success we swap both and rebuild the manage link, treating the old link as
// dead. The token is never emitted in widget events or logged.

import type { ResolvedWidgetConfig } from '../types';
import type {
	AppointmentBooked,
	AppointmentView,
	BookAppointmentInput,
	TimeSlot
} from '../appointments/types';
import {
	AppointmentError,
	bookAppointment,
	cancelAppointment,
	getAppointment,
	listSlots,
	rescheduleAppointment
} from '../appointments/api';
import { AppointmentSlotPicker } from '../components/AppointmentSlotPicker';
import {
	AppointmentBookingForm,
	type BookingFormDetails
} from '../components/AppointmentBookingForm';
import { AppointmentConfirmation } from '../components/AppointmentConfirmation';
import { AppointmentManageView } from '../components/AppointmentManageView';
import { dayKeyInZone } from '../datetime';
import { resolveStrings, type WidgetStrings } from '../i18n';
import { buildManageLink } from '../appointments/manageLink';

export type AppointmentFlowState =
	| 'idle'
	| 'loadingSlots'
	| 'slotList'
	| 'form'
	| 'booking'
	| 'confirmed'
	| 'manageLoading'
	| 'manageView'
	| 'cancelling'
	| 'rescheduling'
	| 'error';

/** Widget events emitted by the flow (host pages can hook these). */
export type AppointmentFlowEvent =
	| 'appointment:booked'
	| 'appointment:cancelled'
	| 'appointment:rescheduled';

export interface AppointmentFlowOptions {
	/** Base API URL (`ResolvedWidgetConfig.apiUrl`). */
	apiUrl: string;
	/** Queue to book against (from the after-hours signal or widget config). */
	queueId: string;
	/** Lazy widget-session JWT resolver — slots/book are widget-JWT authed. */
	getWidgetToken: () => Promise<string | null>;
	/** IANA rendering/booking zone. Defaults to the browser zone, else "UTC". */
	timezone?: string;
	/** Booking horizon (days) for the slot date range + empty-state copy. */
	horizonDays?: number;
	/** Display locale. */
	locale?: string;
	/** Queue name for the confirmation summary. */
	queueName?: string;
	/** Admin confirmation message, if known. */
	confirmationMessage?: string;
	/** Queue `cancellation_lead_hours`, if known (not in the widget contract). */
	cancellationLeadHours?: number;
	/** Base URL for the convenience manage link. Defaults to page origin. */
	manageBaseUrl?: string;
	/** Bridge to the widget event emitter. */
	emit?: (event: AppointmentFlowEvent, detail: unknown) => void;
}

const DAY_MS = 86_400_000;

function resolveTimezone(tz?: string): string {
	if (tz) return tz;
	try {
		return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
	} catch {
		return 'UTC';
	}
}

export class AppointmentFlow {
	private readonly config: ResolvedWidgetConfig;
	private readonly options: AppointmentFlowOptions;
	private readonly timezone: string;
	private readonly horizonDays: number;
	private readonly strings: WidgetStrings;

	private container: HTMLElement | null = null;
	private state: AppointmentFlowState = 'idle';
	private mode: 'book' | 'reschedule' = 'book';

	// Mounted sub-components (one at a time).
	private picker: AppointmentSlotPicker | null = null;
	private form: AppointmentBookingForm | null = null;
	private confirmation: AppointmentConfirmation | null = null;
	private manageView: AppointmentManageView | null = null;

	// In-memory self-service identity (CS-03 §7) — never persisted.
	private appointmentId: string | null = null;
	private accessToken: string | null = null;
	private manageUrl: string | null = null;
	private appointment: AppointmentView | null = null;
	private chosenSlot: TimeSlot | null = null;

	private controller: AbortController | null = null;

	constructor(config: ResolvedWidgetConfig, options: AppointmentFlowOptions) {
		this.config = config;
		this.options = options;
		this.timezone = resolveTimezone(options.timezone);
		this.horizonDays = options.horizonDays ?? 30;
		this.strings = resolveStrings(options.locale);
	}

	/** Current state — exposed for host instrumentation / tests. */
	get currentState(): AppointmentFlowState {
		return this.state;
	}

	/** Start the booking flow: load slots → pick → form → confirm. */
	mount(container: HTMLElement): void {
		this.container = container;
		this.mode = 'book';
		void this.showSlots();
	}

	/** Start the self-service manage flow from a resolved id + access token. */
	mountManage(container: HTMLElement, ctx: { id: string; accessToken: string }): void {
		this.container = container;
		this.appointmentId = ctx.id;
		this.accessToken = ctx.accessToken;
		this.manageUrl = this.buildManage(ctx.id, ctx.accessToken);
		void this.loadManage();
	}

	destroy(): void {
		this.controller?.abort();
		this.controller = null;
		this.clearComponents();
		if (this.container) this.container.textContent = '';
		this.container = null;
		// Wipe the in-memory secret on teardown.
		this.accessToken = null;
		this.appointmentId = null;
		this.manageUrl = null;
		this.appointment = null;
		this.chosenSlot = null;
		this.state = 'idle';
	}

	// --- Booking path -------------------------------------------------------

	private async showSlots(notice?: string): Promise<void> {
		if (!this.container) return;
		this.state = 'loadingSlots';
		this.resetContainer();
		if (notice) this.container.appendChild(this.renderNotice(notice));

		this.picker = new AppointmentSlotPicker(
			this.config,
			{ timezone: this.timezone, horizonDays: this.horizonDays, locale: this.options.locale },
			(slot) => this.onSlotSelected(slot)
		);
		this.picker.mount(this.container);
		this.picker.setLoading();

		const token = await this.options.getWidgetToken();
		if (!token) {
			this.picker?.setError(this.strings.flow.sessionErrorRetryLater);
			return;
		}

		const { from, to } = this.slotRange();
		this.newController();
		try {
			const slots = await listSlots(
				this.options.apiUrl,
				token,
				{ queue_id: this.options.queueId, from, to },
				this.controller?.signal
			);
			if (this.state !== 'loadingSlots') return; // superseded
			this.picker?.setSlots(slots);
			this.state = 'slotList';
		} catch (err) {
			if (this.isAbort(err)) return;
			this.picker?.setError(this.friendlyMessage(err));
		}
	}

	private onSlotSelected(slot: TimeSlot): void {
		this.chosenSlot = slot;
		if (this.mode === 'reschedule') {
			void this.doReschedule(slot);
			return;
		}
		this.showForm(slot);
	}

	private showForm(slot: TimeSlot): void {
		if (!this.container) return;
		this.state = 'form';
		this.resetContainer();

		this.form = new AppointmentBookingForm(
			this.config,
			{ slot, timezone: this.timezone, locale: this.options.locale },
			(details) => void this.doBook(slot, details),
			() => void this.showSlots()
		);
		this.form.mount(this.container);
	}

	private async doBook(slot: TimeSlot, details: BookingFormDetails): Promise<void> {
		if (!this.form) return;
		this.state = 'booking';
		this.form.setFormError(null);
		this.form.setSubmitting(true);

		const token = await this.options.getWidgetToken();
		if (!token) {
			this.form.setSubmitting(false);
			this.form.setFormError(this.strings.flow.sessionErrorRetry);
			this.state = 'form';
			return;
		}

		const input: BookAppointmentInput = {
			queue_id: this.options.queueId,
			starts_at: slot.starts_at,
			timezone: this.timezone,
			customer_name: details.customer_name
		};
		if (details.customer_email) input.customer_email = details.customer_email;
		if (details.customer_phone) input.customer_phone = details.customer_phone;
		if (details.notes) input.notes = details.notes;

		this.newController();
		try {
			const booked = await bookAppointment(
				this.options.apiUrl,
				token,
				input,
				this.controller?.signal
			);
			this.adoptBooked(booked);
			this.showConfirmation(booked);
			this.options.emit?.('appointment:booked', {
				id: booked.id,
				starts_at: booked.starts_at,
				ends_at: booked.ends_at,
				status: booked.status
			});
		} catch (err) {
			if (this.isAbort(err)) return;
			this.form?.setSubmitting(false);
			this.handleBookError(err);
		}
	}

	/** Route a book/reschedule error to the most actionable state (AC#6). */
	private handleBookError(err: unknown): void {
		const code = err instanceof AppointmentError ? err.code : 'network';
		const message = this.friendlyMessage(err);
		switch (code) {
			case 'conflict':
				// Slot taken or agent conflict (indistinguishable) — reload slots.
				void this.showSlots(this.strings.flow.slotTaken);
				return;
			case 'lead_time_violation':
			case 'horizon_violation':
			case 'working_hours_violation':
			case 'holiday_violation':
			case 'agent_not_assigned':
			case 'validation':
				// The chosen slot is no longer valid — reload with the reason.
				void this.showSlots(message);
				return;
			case 'rate_limited':
				// Stay on the form so the customer can retry once the window passes.
				this.state = 'form';
				this.form?.setFormError(message);
				return;
			case 'token_invalid':
				// Only reachable on reschedule (token auth) — link is dead.
				this.showManageError(message);
				return;
			default:
				// network / server / not_found — keep the form, allow retry.
				this.state = 'form';
				this.form?.setFormError(message);
		}
	}

	private showConfirmation(booked: AppointmentBooked): void {
		if (!this.container) return;
		this.state = 'confirmed';
		this.resetContainer();
		this.confirmation = new AppointmentConfirmation(this.config, {
			appointmentId: booked.id,
			startsAt: booked.starts_at,
			endsAt: booked.ends_at,
			timezone: this.timezone,
			queueName: this.options.queueName,
			confirmationMessage: this.options.confirmationMessage,
			manageUrl: this.manageUrl ?? undefined,
			locale: this.options.locale
		});
		this.confirmation.mount(this.container);
	}

	// --- Manage path --------------------------------------------------------

	private async loadManage(): Promise<void> {
		if (!this.container || !this.appointmentId || !this.accessToken) return;
		this.state = 'manageLoading';
		this.resetContainer();
		this.container.appendChild(this.renderNotice(this.strings.flow.loadingManage));

		this.newController();
		try {
			const view = await getAppointment(
				this.options.apiUrl,
				this.accessToken,
				this.appointmentId,
				this.controller?.signal
			);
			this.appointment = view;
			this.showManage();
		} catch (err) {
			if (this.isAbort(err)) return;
			this.showManageError(this.friendlyMessage(err));
		}
	}

	private showManage(): void {
		if (!this.container || !this.appointment) return;
		this.state = 'manageView';
		this.resetContainer();

		this.manageView = new AppointmentManageView(
			this.config,
			{
				appointment: this.appointment,
				cancellationLeadHours: this.options.cancellationLeadHours,
				locale: this.options.locale
			},
			{
				onCancel: () => void this.doCancel(),
				onReschedule: () => this.startReschedule(),
				onBookAgain: () => {
					this.mode = 'book';
					void this.showSlots();
				}
			}
		);
		this.manageView.mount(this.container);
	}

	private async doCancel(): Promise<void> {
		if (!this.manageView || !this.appointmentId || !this.accessToken) return;
		this.state = 'cancelling';
		this.manageView.setError(null);
		this.manageView.setBusy('cancel');

		this.newController();
		try {
			await cancelAppointment(
				this.options.apiUrl,
				this.accessToken,
				this.appointmentId,
				this.controller?.signal
			);
			const id = this.appointmentId;
			if (this.appointment) this.appointment = { ...this.appointment, status: 'cancelled' };
			this.manageView.setBusy(null);
			this.showManage();
			this.options.emit?.('appointment:cancelled', { id });
		} catch (err) {
			if (this.isAbort(err)) return;
			this.state = 'manageView';
			this.manageView?.setBusy(null);
			this.manageView?.setError(this.friendlyMessage(err));
		}
	}

	private startReschedule(): void {
		this.mode = 'reschedule';
		void this.showSlots();
	}

	private async doReschedule(slot: TimeSlot): Promise<void> {
		if (!this.appointmentId || !this.accessToken) return;
		this.state = 'rescheduling';
		this.resetContainer();
		this.container?.appendChild(this.renderNotice(this.strings.flow.rescheduling));

		const previousId = this.appointmentId;
		this.newController();
		try {
			const booked = await rescheduleAppointment(
				this.options.apiUrl,
				this.accessToken,
				this.appointmentId,
				slot.starts_at,
				this.controller?.signal
			);
			// Identity swap: NEW id + NEW token; the old link is now dead.
			this.adoptBooked(booked);
			if (this.appointment) {
				this.appointment = {
					...this.appointment,
					id: booked.id,
					starts_at: booked.starts_at,
					ends_at: booked.ends_at,
					status: booked.status
				};
			}
			this.mode = 'book';
			this.showManage();
			this.options.emit?.('appointment:rescheduled', {
				id: booked.id,
				previous_id: previousId,
				starts_at: booked.starts_at,
				ends_at: booked.ends_at
			});
		} catch (err) {
			if (this.isAbort(err)) return;
			this.mode = 'book';
			// Reschedule errors map like booking errors; on a hard token failure the
			// link is dead, otherwise return to the picker with the reason.
			const code = err instanceof AppointmentError ? err.code : 'network';
			if (code === 'token_invalid' || code === 'not_found') {
				this.showManageError(this.friendlyMessage(err));
			} else if (code === 'conflict') {
				void this.showSlots(this.strings.flow.slotTaken);
			} else {
				void this.showSlots(this.friendlyMessage(err));
			}
		}
	}

	private showManageError(message: string): void {
		if (!this.container) return;
		this.state = 'error';
		this.resetContainer();
		const box = this.renderNotice(message, 'error');
		this.container.appendChild(box);
	}

	// --- Helpers ------------------------------------------------------------

	private adoptBooked(booked: AppointmentBooked): void {
		this.appointmentId = booked.id;
		this.accessToken = booked.access_token;
		this.manageUrl = this.buildManage(booked.id, booked.access_token);
	}

	private buildManage(id: string, token: string): string {
		const base =
			this.options.manageBaseUrl ?? (typeof window !== 'undefined' ? window.location.origin : '');
		return buildManageLink(base, id, token);
	}

	private slotRange(): { from: string; to: string } {
		const now = Date.now();
		return {
			from: dayKeyInZone(new Date(now).toISOString(), this.timezone),
			to: dayKeyInZone(new Date(now + this.horizonDays * DAY_MS).toISOString(), this.timezone)
		};
	}

	private friendlyMessage(err: unknown): string {
		const f = this.strings.flow;
		if (!(err instanceof AppointmentError)) {
			return f.generic;
		}
		switch (err.code) {
			case 'conflict':
				return f.slotTaken;
			case 'lead_time_violation':
				return f.leadTime;
			case 'horizon_violation':
				return f.horizon;
			case 'working_hours_violation':
				return f.workingHours;
			case 'holiday_violation':
				return f.holiday;
			case 'cancellation_lead_violation':
				return f.cancellationLead;
			case 'agent_not_assigned':
				return f.agentNotAssigned;
			case 'token_invalid':
				return f.tokenInvalid;
			case 'not_found':
				return f.notFound;
			case 'rate_limited': {
				const secs = err.retryAfterMs ? Math.ceil(err.retryAfterMs / 1000) : null;
				return secs ? f.rateLimitedSeconds(secs) : f.rateLimited;
			}
			case 'validation':
				return f.validation;
			default:
				return f.generic;
		}
	}

	private renderNotice(text: string, tone: 'info' | 'error' = 'info'): HTMLElement {
		const el = document.createElement('div');
		el.setAttribute('role', tone === 'error' ? 'alert' : 'status');
		el.style.fontSize = '13px';
		el.style.lineHeight = '1.5';
		el.style.padding = '10px 12px';
		el.style.marginBottom = '12px';
		el.style.borderRadius = '8px';
		el.style.fontFamily = 'inherit';
		if (tone === 'error') {
			el.style.color = '#B91C1C';
			el.style.background = '#FEF2F2';
		} else {
			el.style.color = this.config.primaryColor;
			el.style.background = 'rgba(0,0,0,0.04)';
		}
		el.textContent = text;
		return el;
	}

	private resetContainer(): void {
		this.clearComponents();
		if (this.container) this.container.textContent = '';
	}

	private clearComponents(): void {
		this.picker?.unmount();
		this.picker = null;
		this.form?.unmount();
		this.form = null;
		this.confirmation?.unmount();
		this.confirmation = null;
		this.manageView?.unmount();
		this.manageView = null;
	}

	private newController(): void {
		this.controller?.abort();
		this.controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
	}

	private isAbort(err: unknown): boolean {
		return (
			(err instanceof DOMException && err.name === 'AbortError') ||
			(err instanceof Error && err.name === 'AbortError')
		);
	}
}
