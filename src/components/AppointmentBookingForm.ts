import type { ResolvedWidgetConfig } from '../types';
import type { TimeSlot } from '../appointments/types';
import { formatDayLabel, formatTimeRangeInZone, formatZoneLabel } from '../datetime';
import { resolveStrings, type WidgetStrings } from '../i18n';
import { applyAppointmentTheme, APPOINTMENT_BASE_CSS } from './appointmentStyles';

/** The contact-detail subset of `BookAppointmentRequest` collected here. */
export interface BookingFormDetails {
	customer_name: string;
	customer_email?: string;
	customer_phone?: string;
	notes?: string;
}

/** Callback fired with the collected, validated details. */
type BookingSubmitCallback = (details: BookingFormDetails) => void;
/** Optional callback to go back to the slot picker. */
type BookingBackCallback = () => void;

export interface BookingFormOptions {
	/** The chosen slot — summarised at the top of the form. */
	slot: TimeSlot;
	/** Rendering zone for the slot summary (same zone the picker used). */
	timezone: string;
	/** Display locale for the summary. Defaults to the widget's English baseline. */
	locale?: string;
}

/** E.164 phone — leading `+`, 7–15 digits. Mirrors the server's accepted format. */
const E164_RE = /^\+[1-9]\d{6,14}$/;
/** Pragmatic email shape — server is authoritative. */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const NOTES_MAX = 2000;

const FORM_CSS = `
  ${APPOINTMENT_BASE_CSS}

  .ux-slot-summary {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 12px;
    border: 1px solid var(--ux-form-border, #E5E7EB);
    border-radius: var(--ux-control-radius, 8px);
    background: var(--ux-form-bg, #F9FAFB);
  }
  .ux-slot-summary .day {
    font-size: 14px;
    font-weight: 600;
    color: var(--ux-fg, #111827);
  }
  .ux-slot-summary .time {
    font-size: 13px;
    color: var(--ux-body-fg, #374151);
  }
  .ux-slot-summary .zone {
    font-size: 12px;
    color: var(--ux-muted-fg, #6B7280);
  }

  .ux-form-grid {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .ux-actions {
    display: flex;
    gap: 8px;
    align-items: center;
  }
  .ux-actions .ux-btn-primary { flex: 1; }
`;

/**
 * Customer-facing booking form. Collects `customer_name` (required),
 * `customer_email`, `customer_phone`, and `notes`, validating client-side
 * before emitting the details to the parent (CS-13), which combines them with
 * the slot/queue/timezone and calls `bookAppointment`.
 *
 * Validation (CS-12 / CS-02 finding #8):
 *  - name required;
 *  - AT LEAST ONE of email/phone (server CHECK + no contact ⇒ no
 *    confirmation/reminder/manage link);
 *  - email must be valid if provided;
 *  - phone must be E.164 if provided;
 *  - notes ≤ 2000 chars.
 *
 * Framework-free vanilla TS, reusing `PreCallForm`'s field markup/validation
 * idioms via the shared appointment styles.
 */
export class AppointmentBookingForm {
	private host: HTMLElement | null = null;
	private shadow: ShadowRoot | null = null;
	private readonly config: ResolvedWidgetConfig;
	private readonly options: BookingFormOptions;
	private readonly onSubmit: BookingSubmitCallback;
	private readonly onBack: BookingBackCallback | null;
	private readonly strings: WidgetStrings;

	private values: BookingFormDetails = { customer_name: '' };
	private errors: Partial<Record<keyof BookingFormDetails | 'contact', string>> = {};
	private submitting = false;

	constructor(
		config: ResolvedWidgetConfig,
		options: BookingFormOptions,
		onSubmit: BookingSubmitCallback,
		onBack?: BookingBackCallback
	) {
		this.config = config;
		this.options = options;
		this.onSubmit = onSubmit;
		this.onBack = onBack ?? null;
		this.strings = resolveStrings(options.locale);
	}

	mount(container: HTMLElement): void {
		this.host = document.createElement('div');
		this.shadow = this.host.attachShadow({ mode: 'closed' });

		const style = document.createElement('style');
		style.textContent = FORM_CSS;
		this.shadow.appendChild(style);

		applyAppointmentTheme(this.host, this.config);

		container.appendChild(this.host);
		this.render();
	}

	unmount(): void {
		this.host?.remove();
		this.host = null;
		this.shadow = null;
		this.values = { customer_name: '' };
		this.errors = {};
	}

	/** Toggle the submit button's loading state (parent owns the network call). */
	setSubmitting(submitting: boolean): void {
		this.submitting = submitting;
		if (!this.shadow) return;
		const btn = this.shadow.querySelector('.ux-btn-primary') as HTMLButtonElement | null;
		if (!btn) return;
		btn.disabled = submitting;
		btn.innerHTML = submitting
			? `<span class="ux-spinner"></span>${this.strings.form.submitting}`
			: this.strings.form.submit;
	}

	/** Surface a submission error (e.g. a server 409/422) above the button. */
	setFormError(message: string | null): void {
		if (!this.shadow) return;
		const el = this.shadow.querySelector('.ux-form-error') as HTMLElement | null;
		if (!el) return;
		el.textContent = message ?? '';
		el.style.display = message ? 'block' : 'none';
	}

	private render(): void {
		if (!this.shadow) return;
		const existing = this.shadow.querySelector('.ux-appt');
		existing?.remove();

		const root = document.createElement('div');
		root.className = 'ux-appt';

		const heading = document.createElement('div');
		heading.className = 'ux-appt-heading';
		heading.textContent = this.strings.form.heading;
		root.appendChild(heading);

		root.appendChild(this.renderSummary());

		const form = document.createElement('form');
		form.className = 'ux-form-grid';
		form.noValidate = true;

		form.appendChild(
			this.field('customer_name', this.strings.form.nameLabel, 'text', {
				required: true,
				autocomplete: 'name'
			})
		);
		form.appendChild(
			this.field('customer_email', this.strings.form.emailLabel, 'email', { autocomplete: 'email' })
		);
		form.appendChild(
			this.field('customer_phone', this.strings.form.phoneLabel, 'tel', {
				placeholder: '+15551234567',
				autocomplete: 'tel'
			})
		);
		form.appendChild(this.field('notes', this.strings.form.notesLabel, 'textarea', {}));

		const formError = document.createElement('div');
		formError.className = 'ux-form-error';
		formError.style.display = 'none';
		form.appendChild(formError);

		const actions = document.createElement('div');
		actions.className = 'ux-actions';
		if (this.onBack) {
			const back = document.createElement('button');
			back.type = 'button';
			back.className = 'ux-btn-secondary';
			back.textContent = this.strings.form.back;
			back.addEventListener('click', () => this.onBack?.());
			actions.appendChild(back);
		}
		const submit = document.createElement('button');
		submit.type = 'submit';
		submit.className = 'ux-btn-primary';
		submit.style.background = this.config.primaryColor;
		submit.textContent = this.strings.form.submit;
		actions.appendChild(submit);
		form.appendChild(actions);

		form.addEventListener('submit', (e) => {
			e.preventDefault();
			this.handleSubmit();
		});

		root.appendChild(form);
		this.shadow.appendChild(root);
	}

	private renderSummary(): HTMLElement {
		const { slot, timezone, locale } = this.options;
		const box = document.createElement('div');
		box.className = 'ux-slot-summary';

		const day = document.createElement('div');
		day.className = 'day';
		day.textContent = formatDayLabel(slot.starts_at, timezone, locale);
		box.appendChild(day);

		const time = document.createElement('div');
		time.className = 'time';
		time.textContent = formatTimeRangeInZone(slot.starts_at, slot.ends_at, timezone, locale);
		box.appendChild(time);

		const zone = document.createElement('div');
		zone.className = 'zone';
		zone.textContent = formatZoneLabel(timezone, slot.starts_at);
		box.appendChild(zone);

		return box;
	}

	private field(
		key: keyof BookingFormDetails,
		label: string,
		type: 'text' | 'email' | 'tel' | 'textarea',
		opts: { required?: boolean; placeholder?: string; autocomplete?: string }
	): HTMLElement {
		const wrapper = document.createElement('div');
		wrapper.className = 'ux-field';
		wrapper.dataset.fieldId = key;

		const id = `ux-appt-${key}`;
		const labelEl = document.createElement('label');
		labelEl.setAttribute('for', id);
		labelEl.textContent = label;
		if (opts.required) {
			const req = document.createElement('span');
			req.className = 'required';
			req.textContent = '*';
			labelEl.appendChild(req);
		}
		wrapper.appendChild(labelEl);

		const input =
			type === 'textarea' ? document.createElement('textarea') : document.createElement('input');
		input.id = id;
		if (input instanceof HTMLInputElement) input.type = type;
		if (opts.placeholder) input.placeholder = opts.placeholder;
		if (opts.autocomplete) input.setAttribute('autocomplete', opts.autocomplete);
		if (key === 'notes' && input instanceof HTMLTextAreaElement) input.maxLength = NOTES_MAX;
		input.setAttribute('aria-describedby', `${id}-error`);
		input.addEventListener('input', () => {
			const v = input.value;
			if (key === 'customer_name') this.values.customer_name = v;
			else this.values[key] = v;
			this.clearFieldError(key);
		});
		wrapper.appendChild(input);

		const error = document.createElement('div');
		error.className = 'ux-field-error';
		error.id = `${id}-error`;
		wrapper.appendChild(error);

		return wrapper;
	}

	private validate(): boolean {
		this.errors = {};

		const name = this.values.customer_name.trim();
		const email = this.values.customer_email?.trim() ?? '';
		const phone = this.values.customer_phone?.trim() ?? '';
		const notes = this.values.notes ?? '';

		if (!name) this.errors.customer_name = this.strings.form.errorName;

		if (!email && !phone) {
			// Surfaced on both contact fields so the customer sees it wherever they look.
			this.errors.customer_email = this.strings.form.errorContactField;
			this.errors.customer_phone = this.strings.form.errorContactField;
			this.errors.contact = this.strings.form.errorContactJoint;
		} else {
			if (email && !EMAIL_RE.test(email)) {
				this.errors.customer_email = this.strings.form.errorEmail;
			}
			if (phone && !E164_RE.test(phone)) {
				this.errors.customer_phone = this.strings.form.errorPhone;
			}
		}

		if (notes.length > NOTES_MAX) {
			this.errors.notes = this.strings.form.errorNotes(NOTES_MAX);
		}

		this.showErrors();
		return Object.keys(this.errors).length === 0;
	}

	private showErrors(): void {
		if (!this.shadow) return;
		const fields: (keyof BookingFormDetails)[] = [
			'customer_name',
			'customer_email',
			'customer_phone',
			'notes'
		];
		for (const key of fields) {
			const wrapper = this.shadow.querySelector(`[data-field-id="${key}"]`);
			if (!wrapper) continue;
			const errorEl = wrapper.querySelector('.ux-field-error');
			const inputEl = wrapper.querySelector('input, textarea');
			const error = this.errors[key];
			if (errorEl) errorEl.textContent = error ?? '';
			if (inputEl) {
				if (error) {
					inputEl.classList.add('invalid');
					inputEl.setAttribute('aria-invalid', 'true');
				} else {
					inputEl.classList.remove('invalid');
					inputEl.removeAttribute('aria-invalid');
				}
			}
		}
	}

	private clearFieldError(key: keyof BookingFormDetails): void {
		// Contact errors are paired; clearing one clears the joint message.
		const cleared =
			key === 'customer_email' || key === 'customer_phone'
				? (['customer_email', 'customer_phone', 'contact'] as const)
				: ([key] as const);
		let changed = false;
		for (const k of cleared) {
			if (this.errors[k]) {
				delete this.errors[k];
				changed = true;
			}
		}
		if (changed) this.showErrors();
	}

	private handleSubmit(): void {
		if (this.submitting) return;
		if (!this.validate()) return;

		const details: BookingFormDetails = { customer_name: this.values.customer_name.trim() };
		const email = this.values.customer_email?.trim();
		const phone = this.values.customer_phone?.trim();
		const notes = this.values.notes?.trim();
		if (email) details.customer_email = email;
		if (phone) details.customer_phone = phone;
		if (notes) details.notes = notes;

		this.onSubmit(details);
	}
}
