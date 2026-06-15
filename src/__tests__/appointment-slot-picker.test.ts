import { describe, it, expect, beforeEach, vi } from 'vitest';
import { AppointmentSlotPicker } from '../components/AppointmentSlotPicker';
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

/** Reach into the closed shadow root (matches the CallOverlay test idiom). */
function shadowOf(c: AppointmentSlotPicker): ShadowRoot {
	return (c as unknown as { shadow: ShadowRoot }).shadow;
}

function mount(picker: AppointmentSlotPicker): void {
	const container = document.createElement('div');
	document.body.appendChild(container);
	picker.mount(container);
}

describe('AppointmentSlotPicker', () => {
	beforeEach(() => {
		document.body.innerHTML = '';
	});

	it('starts in a loading state', () => {
		const picker = new AppointmentSlotPicker(config, { timezone: 'UTC' }, () => {});
		mount(picker);
		expect(shadowOf(picker).querySelector('.ux-status-spinner')).not.toBeNull();
	});

	it('groups slots by day in the configured timezone', () => {
		// 23:00Z Jun-10 and 02:00Z Jun-11 are different UTC days, but the SAME
		// day in America/New_York (EDT, UTC-4 → 19:00 and 22:00 on Jun-10).
		const slots: TimeSlot[] = [
			{ starts_at: '2026-06-10T23:00:00Z', ends_at: '2026-06-10T23:30:00Z', available_capacity: 1 },
			{ starts_at: '2026-06-11T02:00:00Z', ends_at: '2026-06-11T02:30:00Z', available_capacity: 1 }
		];

		const nyPicker = new AppointmentSlotPicker(config, { timezone: 'America/New_York' }, () => {});
		mount(nyPicker);
		nyPicker.setSlots(slots);
		expect(shadowOf(nyPicker).querySelectorAll('.ux-day')).toHaveLength(1);

		const utcPicker = new AppointmentSlotPicker(config, { timezone: 'UTC' }, () => {});
		mount(utcPicker);
		utcPicker.setSlots(slots);
		expect(shadowOf(utcPicker).querySelectorAll('.ux-day')).toHaveLength(2);
	});

	it('always shows the timezone label', () => {
		const picker = new AppointmentSlotPicker(config, { timezone: 'Europe/Berlin' }, () => {});
		mount(picker);
		picker.setSlots([
			{ starts_at: '2026-06-10T09:00:00Z', ends_at: '2026-06-10T09:30:00Z', available_capacity: 1 }
		]);
		const zone = shadowOf(picker).querySelector('.ux-appt-zone');
		expect(zone?.textContent).toContain('Europe/Berlin');
	});

	it('renders full slots (capacity <= 0) as non-selectable', () => {
		const onSelect = vi.fn();
		const picker = new AppointmentSlotPicker(config, { timezone: 'UTC' }, onSelect);
		mount(picker);
		picker.setSlots([
			{ starts_at: '2026-06-10T09:00:00Z', ends_at: '2026-06-10T09:30:00Z', available_capacity: 0 },
			{ starts_at: '2026-06-10T10:00:00Z', ends_at: '2026-06-10T10:30:00Z', available_capacity: 2 }
		]);

		const times = shadowOf(picker).querySelectorAll<HTMLButtonElement>('.ux-time');
		expect(times).toHaveLength(2);
		expect(times[0].disabled).toBe(true);
		expect(times[1].disabled).toBe(false);

		// Clicking the full slot does nothing.
		times[0].click();
		expect(onSelect).not.toHaveBeenCalled();
	});

	it('never surfaces a raw capacity count', () => {
		const picker = new AppointmentSlotPicker(config, { timezone: 'UTC' }, () => {});
		mount(picker);
		picker.setSlots([
			{ starts_at: '2026-06-10T09:00:00Z', ends_at: '2026-06-10T09:30:00Z', available_capacity: 7 }
		]);
		// Inspect only the rendered content (not the <style> hex colors).
		const rendered = shadowOf(picker).querySelector('.ux-appt')?.textContent ?? '';
		expect(rendered).not.toContain('7');
	});

	it('shows an empty state with the horizon length', () => {
		const picker = new AppointmentSlotPicker(
			config,
			{ timezone: 'UTC', horizonDays: 14 },
			() => {}
		);
		mount(picker);
		picker.setSlots([]);
		const status = shadowOf(picker).querySelector('.ux-status');
		expect(status?.textContent).toContain('14');
	});

	it('shows an error state', () => {
		const picker = new AppointmentSlotPicker(config, { timezone: 'UTC' }, () => {});
		mount(picker);
		picker.setError('Boom');
		expect(shadowOf(picker).querySelector('.ux-status')?.textContent).toContain('Boom');
	});

	it('fires onSelect with the chosen slot', () => {
		const onSelect = vi.fn();
		const picker = new AppointmentSlotPicker(config, { timezone: 'UTC' }, onSelect);
		mount(picker);
		const slot: TimeSlot = {
			starts_at: '2026-06-10T09:00:00Z',
			ends_at: '2026-06-10T09:30:00Z',
			available_capacity: 1
		};
		picker.setSlots([slot]);

		const time = shadowOf(picker).querySelector<HTMLButtonElement>('.ux-time');
		time?.click();
		expect(onSelect).toHaveBeenCalledWith(slot);
	});
});
