// Date/time formatting helpers for the widget SDK appointment flow.
//
// NO date library (CS-03 §3): native `Intl.DateTimeFormat` only. This is a
// mirror-with-attribution of the app's zone helpers in
// `src/lib/i18n/format.ts` — the widget bundle is standalone + tree-shakeable
// and must NOT import from the app's `$lib/*`.
//
// RULE (CS-03 §3 / §7): every appointment time is rendered in the
// appointment's IANA timezone, never the browser zone. `TimeSlot` carries no
// timezone, so callers pass the rendering zone explicitly (the booking zone
// CS-13 also sends back). The zone label is always shown so the customer knows
// which zone the times are in.

/** Default display locale used when a caller passes no `locale`. Components now
 * thread the widget's resolved locale (CS-14, see `i18n.ts` / `WidgetConfig.locale`)
 * through to these helpers; this is the English fallback. */
const DEFAULT_LOCALE = 'en-US';

/**
 * Stable, sortable day key (`YYYY-MM-DD`) for an instant rendered in `timeZone`.
 * Built from `formatToParts` so it is independent of the locale's date layout.
 */
export function dayKeyInZone(iso: string, timeZone: string): string {
	const parts = new Intl.DateTimeFormat('en-US', {
		timeZone,
		year: 'numeric',
		month: '2-digit',
		day: '2-digit'
	}).formatToParts(new Date(iso));
	const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? '';
	return `${get('year')}-${get('month')}-${get('day')}`;
}

/** Human day label, e.g. `Wed, Jun 10` — rendered in `timeZone`. */
export function formatDayLabel(iso: string, timeZone: string, locale = DEFAULT_LOCALE): string {
	return new Intl.DateTimeFormat(locale, {
		timeZone,
		weekday: 'short',
		month: 'short',
		day: 'numeric'
	}).format(new Date(iso));
}

/** Time-of-day label, e.g. `9:00 AM` — rendered in `timeZone`. */
export function formatTimeInZone(iso: string, timeZone: string, locale = DEFAULT_LOCALE): string {
	return new Intl.DateTimeFormat(locale, {
		timeZone,
		hour: 'numeric',
		minute: '2-digit'
	}).format(new Date(iso));
}

/** `9:00 AM – 9:30 AM` range, both ends rendered in `timeZone`. */
export function formatTimeRangeInZone(
	startIso: string,
	endIso: string,
	timeZone: string,
	locale = DEFAULT_LOCALE
): string {
	return `${formatTimeInZone(startIso, timeZone, locale)} – ${formatTimeInZone(endIso, timeZone, locale)}`;
}

/** Full date + time, e.g. `Wednesday, June 10, 2026 at 9:00 AM` — in `timeZone`. */
export function formatDateTimeInZone(
	iso: string,
	timeZone: string,
	locale = DEFAULT_LOCALE
): string {
	return new Intl.DateTimeFormat(locale, {
		timeZone,
		weekday: 'long',
		year: 'numeric',
		month: 'long',
		day: 'numeric',
		hour: 'numeric',
		minute: '2-digit'
	}).format(new Date(iso));
}

/**
 * Zone label for display, e.g. `Europe/Berlin (CEST)`. Anchored to `iso` when
 * given so the short name reflects DST at the appointment instant (falls back
 * to "now" only when no instant is available).
 */
export function formatZoneLabel(timeZone: string, iso?: string): string {
	const anchor = iso ? new Date(iso) : new Date();
	const parts = new Intl.DateTimeFormat('en-US', {
		timeZone,
		timeZoneName: 'short'
	}).formatToParts(anchor);
	const tzName = parts.find((p) => p.type === 'timeZoneName')?.value;
	return tzName ? `${timeZone} (${tzName})` : timeZone;
}

/**
 * Build a downloadable `.ics` calendar event as a `data:` URL. No dependency —
 * a single VEVENT with UTC `DTSTART`/`DTEND` (CS-12 "add to calendar" only if
 * trivially doable with a generated data URL).
 */
export function buildIcsDataUrl(opts: {
	id: string;
	startsAt: string;
	endsAt: string;
	title: string;
	description?: string;
}): string {
	const toUtc = (iso: string): string =>
		new Date(iso)
			.toISOString()
			.replace(/[-:]/g, '')
			.replace(/\.\d{3}/, '');
	// Escape per RFC 5545: backslash, comma, semicolon, newline.
	const esc = (s: string): string =>
		s
			.replace(/\\/g, '\\\\')
			.replace(/([,;])/g, '\\$1')
			.replace(/\r?\n/g, '\\n');

	const lines = [
		'BEGIN:VCALENDAR',
		'VERSION:2.0',
		'PRODID:-//Univerx//Appointment//EN',
		'BEGIN:VEVENT',
		`UID:${esc(opts.id)}@univerx`,
		`DTSTAMP:${toUtc(opts.startsAt)}`,
		`DTSTART:${toUtc(opts.startsAt)}`,
		`DTEND:${toUtc(opts.endsAt)}`,
		`SUMMARY:${esc(opts.title)}`
	];
	if (opts.description) lines.push(`DESCRIPTION:${esc(opts.description)}`);
	lines.push('END:VEVENT', 'END:VCALENDAR');

	return `data:text/calendar;charset=utf-8,${encodeURIComponent(lines.join('\r\n'))}`;
}
