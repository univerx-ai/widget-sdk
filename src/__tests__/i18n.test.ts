import { describe, it, expect } from 'vitest';
import { resolveStrings, normalizeLocale, type WidgetStrings } from '../i18n';

/** Walk a strings bundle and assert every leaf is a non-empty string or fn. */
function assertComplete(strings: WidgetStrings): void {
	const visit = (node: unknown, path: string): void => {
		if (typeof node === 'string') {
			expect(node, `${path} should be non-empty`).not.toBe('');
			return;
		}
		if (typeof node === 'function') return; // parameterised copy
		expect(node, `${path} should be an object`).toBeTypeOf('object');
		for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
			visit(v, `${path}.${k}`);
		}
	};
	visit(strings, 'strings');
}

describe('widget i18n', () => {
	it('normalizes locale tags to a supported locale, defaulting to en', () => {
		expect(normalizeLocale('de')).toBe('de');
		expect(normalizeLocale('de-DE')).toBe('de');
		expect(normalizeLocale('DE')).toBe('de');
		expect(normalizeLocale('en-US')).toBe('en');
		expect(normalizeLocale('fr')).toBe('en');
		expect(normalizeLocale(undefined)).toBe('en');
		expect(normalizeLocale(null)).toBe('en');
		expect(normalizeLocale('')).toBe('en');
	});

	it('resolves the English bundle for unsupported / missing locales', () => {
		expect(resolveStrings('fr').picker.heading).toBe(resolveStrings('en').picker.heading);
		expect(resolveStrings(undefined).form.submit).toBe('Book appointment');
	});

	it('resolves a fully-translated German bundle distinct from English', () => {
		const en = resolveStrings('en');
		const de = resolveStrings('de-DE');
		expect(de.form.submit).toBe('Termin buchen');
		expect(de.entry.cta).not.toBe(en.entry.cta);
		expect(de.confirmation.title).toBe('Termin bestätigt');
	});

	it('has every leaf populated in both locales (no placeholders)', () => {
		assertComplete(resolveStrings('en'));
		assertComplete(resolveStrings('de'));
	});

	it('translates every AppointmentStatus label in both locales', () => {
		const statuses = [
			'confirmed',
			'reminded',
			'activated',
			'in_progress',
			'completed',
			'cancelled',
			'no_show',
			'expired'
		] as const;
		for (const locale of ['en', 'de'] as const) {
			const labels = resolveStrings(locale).manage.status;
			for (const s of statuses) {
				expect(labels[s], `${locale}.${s}`).toBeTruthy();
			}
		}
	});

	it('interpolates parameterised copy in both locales', () => {
		expect(resolveStrings('en').picker.empty(14)).toContain('14');
		expect(resolveStrings('de').picker.empty(14)).toContain('14');
		expect(resolveStrings('en').flow.rateLimitedSeconds(30)).toContain('30');
		expect(resolveStrings('de').flow.rateLimitedSeconds(30)).toContain('30');
		expect(resolveStrings('de').confirmation.withQueue('Sales')).toBe('mit Sales');
	});
});
