import { describe, it, expect, beforeEach, vi } from 'vitest';
import { AppointmentBookingForm } from '../components/AppointmentBookingForm';
import type { BookingFormDetails } from '../components/AppointmentBookingForm';
import type { ResolvedWidgetConfig } from '../types';
import type { TimeSlot } from '../appointments/types';

const config: ResolvedWidgetConfig = {
	widgetKey: 'wk_test',
	apiUrl: 'https://api.test.com/api/v1',
	position: 'bottom-right',
	greeting: 'Hello',
	primaryColor: '#4F46E5',
	fontFamily: 'system',
	borderRadius: 'md',
	buttonShape: 'rounded',
	darkMode: false,
	locale: 'en'
};

const slot: TimeSlot = {
	starts_at: '2026-06-10T09:00:00Z',
	ends_at: '2026-06-10T09:30:00Z',
	available_capacity: 1
};

function shadowOf(form: AppointmentBookingForm): ShadowRoot {
	return (form as unknown as { shadow: ShadowRoot }).shadow;
}

function build(onSubmit: (d: BookingFormDetails) => void): AppointmentBookingForm {
	const form = new AppointmentBookingForm(config, { slot, timezone: 'Europe/Berlin' }, onSubmit);
	const container = document.createElement('div');
	document.body.appendChild(container);
	form.mount(container);
	return form;
}

function setField(form: AppointmentBookingForm, key: string, value: string): void {
	const el = shadowOf(form).querySelector<HTMLInputElement | HTMLTextAreaElement>(
		`#ux-appt-${key}`
	);
	if (!el) throw new Error(`field ${key} not found`);
	el.value = value;
	el.dispatchEvent(new Event('input'));
}

function submit(form: AppointmentBookingForm): void {
	const formEl = shadowOf(form).querySelector('form');
	formEl?.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
}

describe('AppointmentBookingForm', () => {
	beforeEach(() => {
		document.body.innerHTML = '';
	});

	it('shows the chosen slot summary with the timezone', () => {
		const form = build(vi.fn());
		const summary = shadowOf(form).querySelector('.ux-slot-summary');
		expect(summary?.textContent).toContain('Europe/Berlin');
	});

	it('blocks submit when the name is empty', () => {
		const onSubmit = vi.fn();
		const form = build(onSubmit);
		setField(form, 'customer_email', 'ada@example.com');
		submit(form);
		expect(onSubmit).not.toHaveBeenCalled();
		const err = shadowOf(form).querySelector('[data-field-id="customer_name"] .ux-field-error');
		expect(err?.textContent ?? '').not.toBe('');
	});

	it('blocks submit when name is present but no email/phone is given', () => {
		const onSubmit = vi.fn();
		const form = build(onSubmit);
		setField(form, 'customer_name', 'Ada Lovelace');
		submit(form);
		expect(onSubmit).not.toHaveBeenCalled();
		const emailErr = shadowOf(form).querySelector(
			'[data-field-id="customer_email"] .ux-field-error'
		);
		expect(emailErr?.textContent ?? '').not.toBe('');
	});

	it('blocks submit on an invalid email', () => {
		const onSubmit = vi.fn();
		const form = build(onSubmit);
		setField(form, 'customer_name', 'Ada');
		setField(form, 'customer_email', 'not-an-email');
		submit(form);
		expect(onSubmit).not.toHaveBeenCalled();
	});

	it('blocks submit on a non-E.164 phone', () => {
		const onSubmit = vi.fn();
		const form = build(onSubmit);
		setField(form, 'customer_name', 'Ada');
		setField(form, 'customer_phone', '0049 151 23456');
		submit(form);
		expect(onSubmit).not.toHaveBeenCalled();
	});

	it('accepts an E.164 phone with no email', () => {
		const onSubmit = vi.fn();
		const form = build(onSubmit);
		setField(form, 'customer_name', 'Ada');
		setField(form, 'customer_phone', '+4915123456789');
		submit(form);
		expect(onSubmit).toHaveBeenCalledTimes(1);
		expect(onSubmit.mock.calls[0][0]).toEqual({
			customer_name: 'Ada',
			customer_phone: '+4915123456789'
		});
	});

	it('emits trimmed details on a valid submit', () => {
		const onSubmit = vi.fn();
		const form = build(onSubmit);
		setField(form, 'customer_name', '  Ada Lovelace  ');
		setField(form, 'customer_email', 'ada@example.com');
		setField(form, 'notes', 'Prefer afternoons');
		submit(form);
		expect(onSubmit).toHaveBeenCalledWith({
			customer_name: 'Ada Lovelace',
			customer_email: 'ada@example.com',
			notes: 'Prefer afternoons'
		});
	});

	it('blocks submit when notes exceed 2000 characters', () => {
		const onSubmit = vi.fn();
		const form = build(onSubmit);
		setField(form, 'customer_name', 'Ada');
		setField(form, 'customer_email', 'ada@example.com');
		setField(form, 'notes', 'x'.repeat(2001));
		submit(form);
		expect(onSubmit).not.toHaveBeenCalled();
	});
});
