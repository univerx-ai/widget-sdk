import type { ResolvedWidgetConfig } from '../types';
import { buildIcsDataUrl, formatDateTimeInZone, formatZoneLabel } from '../datetime';
import { resolveStrings, type WidgetStrings } from '../i18n';
import { applyAppointmentTheme, APPOINTMENT_BASE_CSS } from './appointmentStyles';

export interface ConfirmationDetails {
	/** Appointment id (used only for the .ics UID — never displayed). */
	appointmentId: string;
	/** Booked start instant (UTC ISO). */
	startsAt: string;
	/** Booked end instant (UTC ISO). */
	endsAt: string;
	/** Rendering zone — the customer's booking zone. */
	timezone: string;
	/** Optional queue name to show ("with {queueName}"). */
	queueName?: string;
	/** Optional admin-configured confirmation message. */
	confirmationMessage?: string;
	/**
	 * Manage link (CS-13 builds it from the appointment id + access token). When
	 * present, a "Manage your appointment" affordance is shown. This component
	 * only DISPLAYS the link it is given — it never builds or stores the token.
	 */
	manageUrl?: string;
	/** Display locale. Defaults to the widget's English baseline. */
	locale?: string;
}

const CONFIRMATION_CSS = `
  ${APPOINTMENT_BASE_CSS}

  .ux-confirm {
    align-items: center;
    text-align: center;
  }

  .ux-check {
    width: 48px;
    height: 48px;
    border-radius: 50%;
    display: flex;
    align-items: center;
    justify-content: center;
    color: #fff;
  }
  .ux-check svg { width: 26px; height: 26px; }

  .ux-confirm-title {
    font-size: 17px;
    font-weight: 600;
    color: var(--ux-fg, #111827);
  }

  .ux-confirm-when {
    font-size: 14px;
    font-weight: 500;
    color: var(--ux-fg, #111827);
  }

  .ux-confirm-queue,
  .ux-confirm-zone {
    font-size: 13px;
    color: var(--ux-body-fg, #6B7280);
  }

  .ux-confirm-message {
    font-size: 13px;
    color: var(--ux-body-fg, #374151);
    line-height: 1.5;
    padding: 12px;
    border-radius: var(--ux-control-radius, 8px);
    background: var(--ux-form-bg, #F9FAFB);
    border: 1px solid var(--ux-form-border, #E5E7EB);
  }

  .ux-confirm-actions {
    display: flex;
    flex-direction: column;
    gap: 8px;
    width: 100%;
  }

  .ux-link {
    display: inline-block;
    text-align: center;
    text-decoration: none;
    color: var(--ux-primary);
    font-size: 14px;
    font-weight: 600;
    padding: 10px 16px;
    border: 1px solid var(--ux-primary);
    border-radius: var(--ux-button-radius, 8px);
    transition: background 0.15s ease;
  }
  .ux-link:hover { background: var(--ux-primary-alpha); }
  .ux-link:focus-visible {
    outline: 2px solid var(--ux-primary);
    outline-offset: 2px;
  }

  .ux-link-muted {
    color: var(--ux-body-fg, #6B7280);
    border-color: var(--ux-form-border, #D1D5DB);
  }
  .ux-link-muted:hover { background: var(--ux-form-bg, #F9FAFB); }
`;

const CHECK_ICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`;

/**
 * Customer-facing booking confirmation. Renders the booked time (in the
 * appointment timezone), the queue (if named), the admin confirmation message
 * (if provided), an "add to calendar" `.ics` download, and the manage-link
 * affordance (the link/token is owned by CS-13 and merely displayed here).
 *
 * Framework-free vanilla TS, matching the existing widget components.
 */
export class AppointmentConfirmation {
	private host: HTMLElement | null = null;
	private shadow: ShadowRoot | null = null;
	private readonly config: ResolvedWidgetConfig;
	private readonly details: ConfirmationDetails;
	private readonly strings: WidgetStrings;

	constructor(config: ResolvedWidgetConfig, details: ConfirmationDetails) {
		this.config = config;
		this.details = details;
		this.strings = resolveStrings(details.locale);
	}

	mount(container: HTMLElement): void {
		this.host = document.createElement('div');
		this.shadow = this.host.attachShadow({ mode: 'closed' });

		const style = document.createElement('style');
		style.textContent = CONFIRMATION_CSS;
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

	private render(): void {
		if (!this.shadow) return;
		const { startsAt, endsAt, timezone, queueName, confirmationMessage, manageUrl, locale } =
			this.details;

		const root = document.createElement('div');
		root.className = 'ux-appt ux-confirm';
		root.setAttribute('role', 'status');
		root.setAttribute('aria-live', 'polite');

		const check = document.createElement('div');
		check.className = 'ux-check';
		check.style.background = this.config.primaryColor;
		check.innerHTML = CHECK_ICON;
		root.appendChild(check);

		const title = document.createElement('div');
		title.className = 'ux-confirm-title';
		title.textContent = this.strings.confirmation.title;
		root.appendChild(title);

		const when = document.createElement('div');
		when.className = 'ux-confirm-when';
		when.textContent = formatDateTimeInZone(startsAt, timezone, locale);
		root.appendChild(when);

		const zone = document.createElement('div');
		zone.className = 'ux-confirm-zone';
		zone.textContent = formatZoneLabel(timezone, startsAt);
		root.appendChild(zone);

		if (queueName) {
			const q = document.createElement('div');
			q.className = 'ux-confirm-queue';
			q.textContent = this.strings.confirmation.withQueue(queueName);
			root.appendChild(q);
		}

		if (confirmationMessage) {
			const msg = document.createElement('div');
			msg.className = 'ux-confirm-message';
			msg.textContent = confirmationMessage;
			root.appendChild(msg);
		}

		const actions = document.createElement('div');
		actions.className = 'ux-confirm-actions';

		// Add to calendar — trivial generated .ics data URL, no dependency.
		const ics = document.createElement('a');
		ics.className = 'ux-link';
		ics.href = buildIcsDataUrl({
			id: this.details.appointmentId,
			startsAt,
			endsAt,
			title: queueName
				? this.strings.confirmation.icsTitle(queueName)
				: this.strings.confirmation.icsTitleNoQueue,
			description: confirmationMessage
		});
		ics.setAttribute('download', 'appointment.ics');
		ics.textContent = this.strings.confirmation.addToCalendar;
		actions.appendChild(ics);

		// Manage affordance — only when CS-13 supplies the link.
		if (manageUrl) {
			const manage = document.createElement('a');
			manage.className = 'ux-link ux-link-muted';
			manage.href = manageUrl;
			// The link carries the access token by contract — keep it out of the
			// referrer (mitigation per CS-02 finding #3 / CS-18).
			manage.setAttribute('rel', 'noreferrer noopener');
			manage.textContent = this.strings.confirmation.manage;
			actions.appendChild(manage);
		}

		root.appendChild(actions);
		this.shadow.appendChild(root);
	}
}
