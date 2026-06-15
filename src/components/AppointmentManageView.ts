import type { ResolvedWidgetConfig } from '../types';
import type { AppointmentStatus, AppointmentView } from '../appointments/types';
import { formatDateTimeInZone, formatZoneLabel } from '../datetime';
import { resolveStrings, type WidgetStrings } from '../i18n';
import { applyAppointmentTheme, APPOINTMENT_BASE_CSS } from './appointmentStyles';

/** Actions the customer can take from the manage view. */
export interface ManageViewCallbacks {
	/** Cancel the appointment (only offered when within the cancellation lead). */
	onCancel: () => void;
	/** Re-open the slot picker to reschedule. */
	onReschedule: () => void;
	/** Start a fresh booking (offered after a cancellation / terminal state). */
	onBookAgain?: () => void;
}

export interface ManageViewOptions {
	/** The customer's appointment (full DTO; only customer-safe fields rendered). */
	appointment: AppointmentView;
	/**
	 * Queue's `cancellation_lead_hours`, if known. The widget contract does NOT
	 * expose this (it's admin-only), so callers may leave it undefined — the
	 * server stays authoritative and a too-late cancel surfaces as a 422
	 * `cancellation_lead_violation`. When provided, the cancel button is
	 * pre-disabled with an explanation once `now + lead > starts_at`.
	 */
	cancellationLeadHours?: number;
	/** Display locale. Defaults to the widget's English baseline. */
	locale?: string;
}

/** Statuses where the customer can still cancel / reschedule. */
const ACTIONABLE_STATUSES: ReadonlySet<AppointmentStatus> = new Set<AppointmentStatus>([
	'confirmed',
	'reminded'
]);

const MANAGE_CSS = `
  ${APPOINTMENT_BASE_CSS}

  .ux-manage-summary {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 14px;
    border: 1px solid var(--ux-form-border, #E5E7EB);
    border-radius: var(--ux-control-radius, 8px);
    background: var(--ux-form-bg, #F9FAFB);
  }
  .ux-manage-when {
    font-size: 15px;
    font-weight: 600;
    color: var(--ux-fg, #111827);
  }
  .ux-manage-zone {
    font-size: 12px;
    color: var(--ux-muted-fg, #6B7280);
  }

  .ux-manage-status {
    display: inline-flex;
    align-self: flex-start;
    margin-top: 4px;
    padding: 2px 10px;
    border-radius: 9999px;
    font-size: 12px;
    font-weight: 600;
  }
  .ux-manage-status[data-tone="ok"] { background: #ECFDF5; color: #047857; }
  .ux-manage-status[data-tone="info"] { background: var(--ux-primary-alpha); color: var(--ux-primary); }
  .ux-manage-status[data-tone="warn"] { background: #FEF3C7; color: #92400E; }
  .ux-manage-status[data-tone="dead"] { background: #F3F4F6; color: #6B7280; }

  .ux-manage-note {
    font-size: 13px;
    line-height: 1.5;
    color: var(--ux-body-fg, #374151);
    padding: 12px;
    border-radius: var(--ux-control-radius, 8px);
    background: var(--ux-form-bg, #F9FAFB);
    border: 1px solid var(--ux-form-border, #E5E7EB);
  }

  .ux-manage-actions {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .ux-manage-actions .ux-btn-primary { background: var(--ux-primary); }

  .ux-manage-hint {
    font-size: 12px;
    color: var(--ux-muted-fg, #6B7280);
  }
`;

interface StatusPresentation {
	tone: 'ok' | 'info' | 'warn' | 'dead';
	label: string;
}

/**
 * Customer-facing self-service manage view (CS-13 §3). Renders the booked time
 * (in the appointment's timezone), the current status, and — for still-active
 * appointments — cancel + reschedule actions. Status-specific branches keep the
 * customer out of a dead "confirmed" screen (CS-13 §3b / AC#5):
 *   - confirmed / reminded → cancel + reschedule
 *   - activated            → honest "an agent will call you" state (no widget
 *                            join path exists via the access token — documented
 *                            server gap, not faked)
 *   - cancelled            → "this booking was cancelled" + optional "book again"
 *   - no_show / completed / expired → terminal informational state
 *
 * Framework-free vanilla TS (closed Shadow DOM), reusing the shared appointment
 * styles + datetime helpers. The parent (`AppointmentFlow`) owns the network
 * calls and drives `setBusy()` / `setError()`.
 */
export class AppointmentManageView {
	private host: HTMLElement | null = null;
	private shadow: ShadowRoot | null = null;
	private readonly config: ResolvedWidgetConfig;
	private readonly options: ManageViewOptions;
	private readonly callbacks: ManageViewCallbacks;
	private readonly strings: WidgetStrings;

	private busy: 'cancel' | 'reschedule' | null = null;
	private errorMessage: string | null = null;

	constructor(
		config: ResolvedWidgetConfig,
		options: ManageViewOptions,
		callbacks: ManageViewCallbacks
	) {
		this.config = config;
		this.options = options;
		this.callbacks = callbacks;
		this.strings = resolveStrings(options.locale);
	}

	mount(container: HTMLElement): void {
		this.host = document.createElement('div');
		this.shadow = this.host.attachShadow({ mode: 'closed' });

		const style = document.createElement('style');
		style.textContent = MANAGE_CSS;
		this.shadow.appendChild(style);

		applyAppointmentTheme(this.host, this.config);

		container.appendChild(this.host);
		this.render();
	}

	unmount(): void {
		this.host?.remove();
		this.host = null;
		this.shadow = null;
	}

	/** Reflect an in-flight cancel/reschedule (parent owns the network call). */
	setBusy(action: 'cancel' | 'reschedule' | null): void {
		this.busy = action;
		this.render();
	}

	/** Surface an action error above the buttons. */
	setError(message: string | null): void {
		this.errorMessage = message;
		this.render();
	}

	/** Whether the cancel action is too late given a known cancellation lead. */
	private cancelTooLate(): boolean {
		const lead = this.options.cancellationLeadHours;
		if (lead === undefined) return false;
		const startMs = Date.parse(this.options.appointment.starts_at);
		if (Number.isNaN(startMs)) return false;
		return Date.now() + lead * 3_600_000 > startMs;
	}

	private statusPresentation(status: AppointmentStatus): StatusPresentation {
		const label = this.strings.manage.status[status] ?? status;
		switch (status) {
			case 'confirmed':
			case 'reminded':
				return { tone: 'ok', label };
			case 'activated':
			case 'in_progress':
				return { tone: 'info', label };
			case 'no_show':
				return { tone: 'warn', label };
			case 'cancelled':
			case 'completed':
			case 'expired':
			default:
				return { tone: 'dead', label };
		}
	}

	private render(): void {
		if (!this.shadow) return;
		const existing = this.shadow.querySelector('.ux-appt');
		existing?.remove();

		const { appointment, locale } = this.options;
		const status = appointment.status;

		const root = document.createElement('div');
		root.className = 'ux-appt';

		const heading = document.createElement('div');
		heading.className = 'ux-appt-heading';
		heading.textContent = this.strings.manage.heading;
		root.appendChild(heading);

		// Summary card (customer-safe fields only — never internal ids/notes).
		const summary = document.createElement('div');
		summary.className = 'ux-manage-summary';

		const when = document.createElement('div');
		when.className = 'ux-manage-when';
		when.textContent = formatDateTimeInZone(appointment.starts_at, appointment.timezone, locale);
		summary.appendChild(when);

		const zone = document.createElement('div');
		zone.className = 'ux-manage-zone';
		zone.textContent = formatZoneLabel(appointment.timezone, appointment.starts_at);
		summary.appendChild(zone);

		const pres = this.statusPresentation(status);
		const badge = document.createElement('span');
		badge.className = 'ux-manage-status';
		badge.dataset.tone = pres.tone;
		badge.textContent = pres.label;
		summary.appendChild(badge);

		root.appendChild(summary);

		if (ACTIONABLE_STATUSES.has(status)) {
			root.appendChild(this.renderActiveActions());
		} else {
			root.appendChild(this.renderStatusBranch(status));
		}

		if (this.errorMessage) {
			const err = document.createElement('div');
			err.className = 'ux-form-error';
			err.setAttribute('role', 'alert');
			err.textContent = this.errorMessage;
			root.appendChild(err);
		}

		this.shadow.appendChild(root);
	}

	private renderActiveActions(): HTMLElement {
		const wrap = document.createElement('div');
		wrap.className = 'ux-manage-actions';

		// Reschedule.
		const reschedule = document.createElement('button');
		reschedule.type = 'button';
		reschedule.className = 'ux-btn-secondary';
		reschedule.textContent = this.strings.manage.reschedule;
		reschedule.disabled = this.busy !== null;
		reschedule.addEventListener('click', () => this.callbacks.onReschedule());
		wrap.appendChild(reschedule);

		// Cancel — disabled + explained when past the cancellation lead.
		const tooLate = this.cancelTooLate();
		const cancel = document.createElement('button');
		cancel.type = 'button';
		cancel.className = 'ux-btn-secondary';
		cancel.textContent =
			this.busy === 'cancel' ? this.strings.manage.cancelling : this.strings.manage.cancel;
		cancel.disabled = tooLate || this.busy !== null;
		if (!tooLate) {
			cancel.addEventListener('click', () => this.callbacks.onCancel());
		}
		wrap.appendChild(cancel);

		if (tooLate) {
			const hint = document.createElement('div');
			hint.className = 'ux-manage-hint';
			hint.textContent = this.strings.manage.tooLateHint;
			wrap.appendChild(hint);
		}

		return wrap;
	}

	private renderStatusBranch(status: AppointmentStatus): HTMLElement {
		const note = document.createElement('div');
		note.className = 'ux-manage-note';

		if (status === 'activated' || status === 'in_progress') {
			// Day-of "join my call" gap (CS-13 §3b): no widget join path exists via
			// the access token, so render an honest state rather than a dead screen.
			note.textContent = this.strings.manage.activatedNote;
			return note;
		}

		if (status === 'cancelled') {
			const wrap = document.createElement('div');
			wrap.className = 'ux-manage-actions';
			note.textContent = this.strings.manage.cancelledNote;
			wrap.appendChild(note);
			if (this.callbacks.onBookAgain) {
				const again = document.createElement('button');
				again.type = 'button';
				again.className = 'ux-btn-primary';
				again.textContent = this.strings.manage.bookAgain;
				again.addEventListener('click', () => this.callbacks.onBookAgain?.());
				wrap.appendChild(again);
			}
			return wrap;
		}

		if (status === 'no_show') {
			note.textContent = this.strings.manage.noShowNote;
		} else {
			// completed / expired / anything terminal.
			note.textContent = this.strings.manage.inactiveNote;
		}

		if (this.callbacks.onBookAgain) {
			const wrap = document.createElement('div');
			wrap.className = 'ux-manage-actions';
			wrap.appendChild(note);
			const again = document.createElement('button');
			again.type = 'button';
			again.className = 'ux-btn-primary';
			again.textContent = this.strings.manage.bookAgain;
			again.addEventListener('click', () => this.callbacks.onBookAgain?.());
			wrap.appendChild(again);
			return wrap;
		}
		return note;
	}
}
