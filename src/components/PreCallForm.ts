import type {
	ResolvedWidgetConfig,
	FormDefinition,
	FormFieldDefinition,
	FormFieldValidation,
	FormSubmissionData,
	QueueTicket
} from '../types';
import { joinQueue } from '../validation';
import { RESET_CSS } from './styles';
import { buttonRadiusFor, controlRadiusFor, fontFamilyFor } from './WidgetPanel';

/**
 * Hex color to rgba with alpha. Local copy (don't import from WidgetBubble) —
 * keeps components decoupled.
 */
function hexToRgba(hex: string, alpha: number): string {
	const match = /^#([0-9a-f]{6})$/i.exec(hex);
	if (!match) return hex;
	const r = parseInt(match[1].substring(0, 2), 16);
	const g = parseInt(match[1].substring(2, 4), 16);
	const b = parseInt(match[1].substring(4, 6), 16);
	return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/** Callback when form is submitted and a queue ticket is created. */
type FormSubmitCallback = (ticket: QueueTicket) => void;
/** Callback to resolve the widget session token (lazy, cached). */
type GetTokenCallback = () => Promise<string | null>;
/**
 * Callback when the queue is closed after-hours with `after_hours_action =
 * 'callback'` — the host should offer the appointment-booking entry (CS-13).
 */
type AfterHoursCallback = (queueId: string) => void;

const FORM_CSS = `
  ${RESET_CSS}

  :host {
    display: block;
    width: 100%;
  }

  .form {
    display: flex;
    flex-direction: column;
    gap: 14px;
    padding: 4px 0;
    font-family: var(--ux-font-family, inherit);
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .field label {
    font-size: 13px;
    font-weight: 500;
    color: var(--ux-form-label, #374151);
  }

  .field label .required {
    color: #EF4444;
    margin-left: 2px;
  }

  .field input,
  .field select,
  .field textarea {
    font-family: inherit;
    font-size: 14px;
    padding: 8px 12px;
    border: 1px solid var(--ux-form-border, #D1D5DB);
    border-radius: var(--ux-control-radius, 8px);
    background: var(--ux-form-bg, #fff);
    color: var(--ux-form-fg, #111827);
    outline: none;
    transition: border-color 0.15s ease, box-shadow 0.15s ease;
    width: 100%;
  }

  .field input:focus,
  .field select:focus,
  .field textarea:focus {
    border-color: var(--ux-primary);
    box-shadow: 0 0 0 3px var(--ux-primary-alpha);
  }

  .field input.invalid,
  .field select.invalid,
  .field textarea.invalid {
    border-color: #EF4444;
  }

  .field textarea {
    resize: vertical;
    min-height: 72px;
  }

  .field-error {
    font-size: 12px;
    color: #EF4444;
    min-height: 16px;
  }

  .radio-group,
  .checkbox-group {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .radio-group label,
  .checkbox-group label,
  .consent-row {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 14px;
    font-weight: 400;
    color: var(--ux-form-label, #374151);
    cursor: pointer;
  }

  .radio-group input,
  .checkbox-group input,
  .consent-row input {
    width: 16px;
    height: 16px;
    accent-color: var(--ux-primary);
    flex-shrink: 0;
    padding: 0;
  }

  .submit-btn {
    padding: 10px 16px;
    border-radius: var(--ux-button-radius, 8px);
    color: #fff;
    font-size: 14px;
    font-weight: 600;
    border: none;
    cursor: pointer;
    transition: opacity 0.15s ease;
    margin-top: 4px;
  }

  .submit-btn:hover:not(:disabled) {
    opacity: 0.9;
  }

  .submit-btn:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }

  .submit-btn .spinner {
    display: inline-block;
    width: 14px;
    height: 14px;
    border: 2px solid rgba(255,255,255,0.3);
    border-top-color: #fff;
    border-radius: 50%;
    animation: ux-spin 0.6s linear infinite;
    vertical-align: middle;
    margin-right: 6px;
  }

  @keyframes ux-spin {
    to { transform: rotate(360deg); }
  }

  .form-error {
    font-size: 13px;
    color: #EF4444;
    text-align: center;
    padding: 8px;
    background: #FEF2F2;
    border-radius: var(--ux-control-radius, 8px);
  }
`;

const SUBMIT_LABEL = 'Join Queue';

const TEXT_INPUT_TYPES = new Set<FormFieldDefinition['field_type']>([
	'Text',
	'FirstName',
	'LastName',
	'Company'
]);

export class PreCallForm {
	private host: HTMLElement | null = null;
	private shadow: ShadowRoot | null = null;
	private readonly config: ResolvedWidgetConfig;
	private readonly formDef: FormDefinition;
	private readonly getToken: GetTokenCallback;
	private readonly onSubmit: FormSubmitCallback;
	private readonly onAfterHours: AfterHoursCallback | null;
	private readonly fields: FormFieldDefinition[];
	private values: FormSubmissionData = {};
	private errors: Record<string, string> = {};
	private loading = false;

	constructor(
		config: ResolvedWidgetConfig,
		formDef: FormDefinition,
		getToken: GetTokenCallback,
		onSubmit: FormSubmitCallback,
		onAfterHours?: AfterHoursCallback
	) {
		this.config = config;
		this.formDef = formDef;
		this.getToken = getToken;
		this.onSubmit = onSubmit;
		this.onAfterHours = onAfterHours ?? null;
		this.fields = [...formDef.fields].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
	}

	mount(container: HTMLElement): void {
		this.host = document.createElement('div');
		this.shadow = this.host.attachShadow({ mode: 'closed' });

		const style = document.createElement('style');
		style.textContent = FORM_CSS;
		this.shadow.appendChild(style);

		this.host.style.setProperty('--ux-primary', this.config.primaryColor);
		this.host.style.setProperty('--ux-primary-alpha', hexToRgba(this.config.primaryColor, 0.2));
		this.host.style.setProperty('--ux-font-family', fontFamilyFor(this.config.fontFamily));
		this.host.style.setProperty('--ux-control-radius', controlRadiusFor(this.config.borderRadius));
		this.host.style.setProperty('--ux-button-radius', buttonRadiusFor(this.config.buttonShape));
		if (this.config.darkMode) {
			this.host.style.setProperty('--ux-form-label', '#cbd5e1');
			this.host.style.setProperty('--ux-form-border', '#334155');
			this.host.style.setProperty('--ux-form-bg', '#1e293b');
			this.host.style.setProperty('--ux-form-fg', '#f1f5f9');
		}

		container.appendChild(this.host);
		this.render();
	}

	unmount(): void {
		this.host?.remove();
		this.host = null;
		this.shadow = null;
		this.values = {};
		this.errors = {};
	}

	private render(): void {
		if (!this.shadow) return;

		const existing = this.shadow.querySelector('.form');
		existing?.remove();

		const form = document.createElement('form');
		form.className = 'form';
		form.noValidate = true;

		for (const field of this.fields) {
			form.appendChild(this.renderField(field));
		}

		const btn = document.createElement('button');
		btn.type = 'submit';
		btn.className = 'submit-btn';
		btn.style.background = this.config.primaryColor;
		btn.textContent = SUBMIT_LABEL;
		form.appendChild(btn);

		const errorDiv = document.createElement('div');
		errorDiv.className = 'form-error';
		errorDiv.style.display = 'none';
		form.appendChild(errorDiv);

		form.addEventListener('submit', (e) => {
			e.preventDefault();
			void this.handleSubmit(form);
		});

		this.shadow.appendChild(form);
	}

	private renderField(field: FormFieldDefinition): HTMLElement {
		const wrapper = document.createElement('div');
		wrapper.className = 'field';
		wrapper.dataset.fieldId = field.id;

		const isGroup =
			field.field_type === 'Radio' ||
			field.field_type === 'Checkbox' ||
			field.field_type === 'MultiSelect' ||
			field.field_type === 'Consent';

		if (field.field_type !== 'Consent') {
			const label = document.createElement('label');
			label.textContent = field.label;
			if (field.required) {
				const req = document.createElement('span');
				req.className = 'required';
				req.textContent = '*';
				label.appendChild(req);
			}
			if (!isGroup) {
				label.setAttribute('for', `ux-field-${field.id}`);
			}
			wrapper.appendChild(label);
		}

		switch (field.field_type) {
			case 'Textarea':
				wrapper.appendChild(this.createTextarea(field));
				break;
			case 'Dropdown':
				wrapper.appendChild(this.createSelect(field));
				break;
			case 'Radio':
				wrapper.appendChild(this.createRadioGroup(field));
				break;
			case 'Checkbox':
			case 'MultiSelect':
				wrapper.appendChild(this.createCheckboxGroup(field));
				break;
			case 'Consent':
				wrapper.appendChild(this.createConsent(field));
				break;
			case 'Number':
			case 'Rating':
				wrapper.appendChild(this.createNumberInput(field));
				break;
			case 'Date':
				wrapper.appendChild(this.createInput(field, 'date'));
				break;
			case 'Email':
				wrapper.appendChild(this.createInput(field, 'email'));
				break;
			case 'Phone':
				wrapper.appendChild(this.createInput(field, 'tel'));
				break;
			case 'File':
				wrapper.appendChild(this.createInput(field, 'file'));
				break;
			default:
				if (TEXT_INPUT_TYPES.has(field.field_type)) {
					wrapper.appendChild(this.createInput(field, 'text'));
				} else {
					wrapper.appendChild(this.createInput(field, 'text'));
				}
				break;
		}

		const errorEl = document.createElement('div');
		errorEl.className = 'field-error';
		wrapper.appendChild(errorEl);

		return wrapper;
	}

	private createInput(field: FormFieldDefinition, type: string): HTMLInputElement {
		const input = document.createElement('input');
		input.id = `ux-field-${field.id}`;
		input.type = type;
		if (field.placeholder) input.placeholder = field.placeholder;
		if (field.validation?.max_length) input.maxLength = field.validation.max_length;
		input.addEventListener('input', () => {
			// File inputs report value as the path placeholder; keep filename only.
			this.values[field.id] = input.value;
			this.clearFieldError(field.id);
		});
		return input;
	}

	private createNumberInput(field: FormFieldDefinition): HTMLInputElement {
		const input = document.createElement('input');
		input.id = `ux-field-${field.id}`;
		input.type = 'number';
		if (field.placeholder) input.placeholder = field.placeholder;

		const v = field.validation;
		if (field.field_type === 'Rating') {
			input.min = String(v?.min_value ?? 1);
			input.max = String(v?.max_value ?? 5);
			input.step = '1';
		} else {
			if (v?.min_value !== undefined) input.min = String(v.min_value);
			if (v?.max_value !== undefined) input.max = String(v.max_value);
			input.step = 'any';
		}

		input.addEventListener('input', () => {
			this.values[field.id] = input.value;
			this.clearFieldError(field.id);
		});
		return input;
	}

	private createTextarea(field: FormFieldDefinition): HTMLTextAreaElement {
		const ta = document.createElement('textarea');
		ta.id = `ux-field-${field.id}`;
		if (field.placeholder) ta.placeholder = field.placeholder;
		if (field.validation?.max_length) ta.maxLength = field.validation.max_length;
		ta.addEventListener('input', () => {
			this.values[field.id] = ta.value;
			this.clearFieldError(field.id);
		});
		return ta;
	}

	private createSelect(field: FormFieldDefinition): HTMLSelectElement {
		const sel = document.createElement('select');
		sel.id = `ux-field-${field.id}`;

		const empty = document.createElement('option');
		empty.value = '';
		empty.textContent = field.placeholder ?? 'Select...';
		sel.appendChild(empty);

		for (const opt of field.options ?? []) {
			const option = document.createElement('option');
			option.value = opt.value;
			option.textContent = opt.label;
			sel.appendChild(option);
		}
		sel.addEventListener('change', () => {
			this.values[field.id] = sel.value;
			this.clearFieldError(field.id);
		});
		return sel;
	}

	private createRadioGroup(field: FormFieldDefinition): HTMLElement {
		const group = document.createElement('div');
		group.className = 'radio-group';

		for (const opt of field.options ?? []) {
			const lbl = document.createElement('label');
			const radio = document.createElement('input');
			radio.type = 'radio';
			radio.name = field.id;
			radio.value = opt.value;
			radio.addEventListener('change', () => {
				this.values[field.id] = radio.value;
				this.clearFieldError(field.id);
			});
			lbl.appendChild(radio);
			lbl.appendChild(document.createTextNode(opt.label));
			group.appendChild(lbl);
		}
		return group;
	}

	private createCheckboxGroup(field: FormFieldDefinition): HTMLElement {
		const group = document.createElement('div');
		group.className = 'checkbox-group';

		for (const opt of field.options ?? []) {
			const lbl = document.createElement('label');
			const cb = document.createElement('input');
			cb.type = 'checkbox';
			cb.value = opt.value;
			cb.addEventListener('change', () => {
				const current = (this.values[field.id] as string[] | undefined) ?? [];
				if (cb.checked) {
					this.values[field.id] = [...current, cb.value];
				} else {
					this.values[field.id] = current.filter((v) => v !== cb.value);
				}
				this.clearFieldError(field.id);
			});
			lbl.appendChild(cb);
			lbl.appendChild(document.createTextNode(opt.label));
			group.appendChild(lbl);
		}
		return group;
	}

	private createConsent(field: FormFieldDefinition): HTMLElement {
		const row = document.createElement('label');
		row.className = 'consent-row';

		const cb = document.createElement('input');
		cb.type = 'checkbox';
		cb.id = `ux-field-${field.id}`;
		cb.addEventListener('change', () => {
			this.values[field.id] = cb.checked;
			this.clearFieldError(field.id);
		});

		const labelText = field.consent_purpose ?? field.placeholder ?? 'I consent';
		const text = document.createElement('span');
		text.textContent = labelText;
		if (field.required) {
			const req = document.createElement('span');
			req.className = 'required';
			req.textContent = '*';
			text.appendChild(req);
		}

		row.appendChild(cb);
		row.appendChild(text);
		return row;
	}

	private validate(): boolean {
		this.errors = {};
		let valid = true;

		for (const field of this.fields) {
			const error = this.validateField(field, this.values[field.id]);
			if (error) {
				this.errors[field.id] = error;
				valid = false;
			}
		}

		this.showErrors();
		return valid;
	}

	private validateField(
		field: FormFieldDefinition,
		value: string | string[] | boolean | undefined
	): string | null {
		const validation: FormFieldValidation | undefined = field.validation;

		if (field.field_type === 'Consent') {
			if (field.required && value !== true) {
				return 'You must consent to continue';
			}
			return null;
		}

		const isMulti = field.field_type === 'Checkbox' || field.field_type === 'MultiSelect';

		if (isMulti) {
			const arr = Array.isArray(value) ? value : [];
			if (field.required && arr.length === 0) {
				return 'This field is required';
			}
			return null;
		}

		const strVal = typeof value === 'string' ? value.trim() : '';

		if (field.required && !strVal) {
			return 'This field is required';
		}
		if (!strVal) return null;

		if (validation?.min_length !== undefined && strVal.length < validation.min_length) {
			return `Must be at least ${validation.min_length} characters`;
		}
		if (validation?.max_length !== undefined && strVal.length > validation.max_length) {
			return `Must be at most ${validation.max_length} characters`;
		}

		if (validation?.pattern) {
			try {
				const re = new RegExp(validation.pattern);
				if (!re.test(strVal)) {
					return validation.pattern_message ?? 'Invalid format';
				}
			} catch {
				// Malformed admin pattern — silently ignore.
			}
		}

		if (field.field_type === 'Number' || field.field_type === 'Rating') {
			const n = Number(strVal);
			if (Number.isNaN(n)) return 'Must be a number';
			if (validation?.min_value !== undefined && n < validation.min_value) {
				return `Must be at least ${validation.min_value}`;
			}
			if (validation?.max_value !== undefined && n > validation.max_value) {
				return `Must be at most ${validation.max_value}`;
			}
		}

		return null;
	}

	private showErrors(): void {
		if (!this.shadow) return;

		for (const field of this.fields) {
			const wrapper = this.shadow.querySelector(`[data-field-id="${field.id}"]`);
			if (!wrapper) continue;

			const errorEl = wrapper.querySelector('.field-error');
			const inputEl = wrapper.querySelector('input, select, textarea');
			const error = this.errors[field.id];

			if (errorEl) errorEl.textContent = error ?? '';
			const isGroup =
				field.field_type === 'Radio' ||
				field.field_type === 'Checkbox' ||
				field.field_type === 'MultiSelect' ||
				field.field_type === 'Consent';
			if (inputEl && !isGroup) {
				if (error) {
					inputEl.classList.add('invalid');
				} else {
					inputEl.classList.remove('invalid');
				}
			}
		}
	}

	private clearFieldError(fieldId: string): void {
		if (!this.errors[fieldId]) return;
		delete this.errors[fieldId];
		if (!this.shadow) return;

		const wrapper = this.shadow.querySelector(`[data-field-id="${fieldId}"]`);
		if (!wrapper) return;
		const errorEl = wrapper.querySelector('.field-error');
		const inputEl = wrapper.querySelector('input, select, textarea');
		if (errorEl) errorEl.textContent = '';
		inputEl?.classList.remove('invalid');
	}

	private async handleSubmit(form: HTMLElement): Promise<void> {
		if (this.loading) return;
		if (!this.validate()) return;

		this.loading = true;
		const btn = form.querySelector('.submit-btn') as HTMLButtonElement | null;
		const errorDiv = form.querySelector('.form-error') as HTMLElement | null;

		const setError = (msg: string) => {
			if (errorDiv) {
				errorDiv.textContent = msg;
				errorDiv.style.display = 'block';
			}
		};

		const stopLoading = () => {
			this.loading = false;
			if (btn) {
				btn.disabled = false;
				btn.textContent = SUBMIT_LABEL;
			}
		};

		if (btn) {
			btn.disabled = true;
			btn.innerHTML = '<span class="spinner"></span>Submitting...';
		}
		if (errorDiv) errorDiv.style.display = 'none';

		const token = await this.getToken();
		if (!token) {
			setError('Could not start a session. Please try again.');
			stopLoading();
			return;
		}

		const result = await joinQueue(this.config.apiUrl, token, this.values);
		if (!result.ok) {
			stopLoading();
			// Queue closed after-hours with callback → hand off to the booking entry.
			if (result.afterHoursCallback && this.onAfterHours) {
				this.onAfterHours(result.queueId);
				return;
			}
			setError('Submission failed. Please try again.');
			return;
		}

		const ticket = result.ticket;
		this.onSubmit({
			ticketId: ticket.ticket_id,
			ticketNumber: ticket.ticket_number,
			position: ticket.position,
			estimatedWaitSeconds: ticket.estimated_wait_seconds
		});
		stopLoading();
	}
}
