import { describe, it, expect, beforeEach } from 'vitest';
import { AppointmentConfirmation } from '../components/AppointmentConfirmation';
import type { ConfirmationDetails } from '../components/AppointmentConfirmation';
import type { ResolvedWidgetConfig } from '../types';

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

const base: ConfirmationDetails = {
	appointmentId: 'appt-1',
	startsAt: '2026-06-10T13:00:00Z',
	endsAt: '2026-06-10T13:30:00Z',
	timezone: 'America/New_York',
	queueName: 'Sales',
	confirmationMessage: 'See you soon!'
};

function shadowOf(c: AppointmentConfirmation): ShadowRoot {
	return (c as unknown as { shadow: ShadowRoot }).shadow;
}

function build(details: ConfirmationDetails): AppointmentConfirmation {
	const c = new AppointmentConfirmation(config, details);
	const container = document.createElement('div');
	document.body.appendChild(container);
	c.mount(container);
	return c;
}

describe('AppointmentConfirmation', () => {
	beforeEach(() => {
		document.body.innerHTML = '';
	});

	it('renders the time in the appointment timezone', () => {
		const c = build(base);
		// 13:00Z in America/New_York (EDT, UTC-4) is 9:00 AM.
		const when = shadowOf(c).querySelector('.ux-confirm-when');
		expect(when?.textContent).toMatch(/9:00/);
		expect(when?.textContent).toMatch(/AM/);
		expect(when?.textContent).toContain('June 10, 2026');
		expect(shadowOf(c).querySelector('.ux-confirm-zone')?.textContent).toContain(
			'America/New_York'
		);
	});

	it('renders the confirmation message and queue name', () => {
		const c = build(base);
		expect(shadowOf(c).querySelector('.ux-confirm-message')?.textContent).toBe('See you soon!');
		expect(shadowOf(c).querySelector('.ux-confirm-queue')?.textContent).toContain('Sales');
	});

	it('offers an .ics add-to-calendar download', () => {
		const c = build(base);
		const ics = shadowOf(c).querySelector<HTMLAnchorElement>('a[download]');
		expect(ics).not.toBeNull();
		expect(ics?.getAttribute('href')).toMatch(/^data:text\/calendar/);
		expect(ics?.getAttribute('href')).toContain('DTSTART');
	});

	it('shows the manage affordance only when a manage URL is given', () => {
		const without = build(base);
		const links = [...shadowOf(without).querySelectorAll('a')].map((a) => a.textContent);
		expect(links).not.toContain('Manage your appointment');

		document.body.innerHTML = '';
		const withLink = build({
			...base,
			manageUrl: 'https://app.test/appointments/appt-1/manage?token=x'
		});
		const manage = [...shadowOf(withLink).querySelectorAll<HTMLAnchorElement>('a')].find(
			(a) => a.textContent === 'Manage your appointment'
		);
		expect(manage).toBeTruthy();
		expect(manage?.href).toContain('/manage?token=x');
		expect(manage?.getAttribute('rel')).toContain('noreferrer');
	});

	it('renders without a confirmation message or queue', () => {
		const c = build({
			appointmentId: 'appt-2',
			startsAt: base.startsAt,
			endsAt: base.endsAt,
			timezone: 'UTC'
		});
		expect(shadowOf(c).querySelector('.ux-confirm-message')).toBeNull();
		expect(shadowOf(c).querySelector('.ux-confirm-queue')).toBeNull();
		expect(shadowOf(c).querySelector('.ux-confirm-title')?.textContent).toContain('confirmed');
	});
});
