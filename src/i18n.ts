// Widget SDK i18n (CS-14 / CS-03 §8).
//
// The widget bundle is standalone + tree-shakeable and MUST NOT import the
// app's Paraglide runtime (`$lib/paraglide`). So instead of pulling in a
// framework, the widget carries its own minimal locale plumbing: a flat
// `WidgetStrings` bundle per supported locale and a `resolveStrings(locale)`
// resolver. Parameterised copy is expressed as small functions so callers stay
// allocation-free and type-checked. This mirrors the namespaces the app uses
// for the same surfaces (slot picker, booking form, confirmation, manage view,
// after-hours entry), kept in EN + DE in lock-step.
//
// Date/time formatting stays in `datetime.ts` (Intl-only); this module owns the
// UI copy only.

import type { AppointmentStatus } from './appointments/types';

/** Locales the widget ships copy for. Everything else falls back to English. */
export type WidgetLocale = 'en' | 'de';

/** Status labels shown in the self-service manage view (badge text). */
export type WidgetStatusLabels = Record<AppointmentStatus, string>;

/** The full copy bundle for one locale. */
export interface WidgetStrings {
	picker: {
		heading: string;
		loading: string;
		error: string;
		empty: (days: number) => string;
		zoneLabel: (zone: string) => string;
		daysAriaLabel: string;
		timesAriaLabel: string;
	};
	form: {
		heading: string;
		nameLabel: string;
		emailLabel: string;
		phoneLabel: string;
		notesLabel: string;
		back: string;
		submit: string;
		submitting: string;
		errorName: string;
		errorContactField: string;
		errorContactJoint: string;
		errorEmail: string;
		errorPhone: string;
		errorNotes: (max: number) => string;
	};
	confirmation: {
		title: string;
		withQueue: (queueName: string) => string;
		addToCalendar: string;
		manage: string;
		icsTitle: (queueName: string) => string;
		icsTitleNoQueue: string;
	};
	manage: {
		heading: string;
		reschedule: string;
		cancel: string;
		cancelling: string;
		tooLateHint: string;
		activatedNote: string;
		cancelledNote: string;
		bookAgain: string;
		noShowNote: string;
		inactiveNote: string;
		status: WidgetStatusLabels;
	};
	flow: {
		sessionErrorRetryLater: string;
		sessionErrorRetry: string;
		slotTaken: string;
		loadingManage: string;
		rescheduling: string;
		generic: string;
		leadTime: string;
		horizon: string;
		workingHours: string;
		holiday: string;
		cancellationLead: string;
		agentNotAssigned: string;
		tokenInvalid: string;
		notFound: string;
		rateLimitedSeconds: (seconds: number) => string;
		rateLimited: string;
		validation: string;
	};
	entry: {
		title: string;
		subtitle: string;
		cta: string;
	};
}

const en: WidgetStrings = {
	picker: {
		heading: 'Choose a time',
		loading: 'Loading available times…',
		error: 'Could not load available times. Please try again.',
		empty: (days) => `No times available in the next ${days} days. Please check back later.`,
		zoneLabel: (zone) => `Times shown in ${zone}`,
		daysAriaLabel: 'Available days',
		timesAriaLabel: 'Available times'
	},
	form: {
		heading: 'Your details',
		nameLabel: 'Name',
		emailLabel: 'Email',
		phoneLabel: 'Phone',
		notesLabel: 'Anything we should know?',
		back: 'Back',
		submit: 'Book appointment',
		submitting: 'Booking…',
		errorName: 'Please enter your name.',
		errorContactField: 'Enter an email or phone so we can confirm.',
		errorContactJoint: 'At least one contact method is required.',
		errorEmail: 'Please enter a valid email address.',
		errorPhone: 'Use international format, e.g. +15551234567.',
		errorNotes: (max) => `Please keep notes under ${max} characters.`
	},
	confirmation: {
		title: 'Appointment confirmed',
		withQueue: (queueName) => `with ${queueName}`,
		addToCalendar: 'Add to calendar',
		manage: 'Manage your appointment',
		icsTitle: (queueName) => `Appointment with ${queueName}`,
		icsTitleNoQueue: 'Appointment'
	},
	manage: {
		heading: 'Your appointment',
		reschedule: 'Reschedule',
		cancel: 'Cancel appointment',
		cancelling: 'Cancelling…',
		tooLateHint:
			'It’s too close to the appointment to cancel online. Please contact us if you can’t make it.',
		activatedNote:
			'It’s time for your appointment — an agent will connect with you at the scheduled time. Please keep this page or your original booking link handy.',
		cancelledNote: 'This appointment has been cancelled.',
		bookAgain: 'Book another time',
		noShowNote:
			'This appointment was marked as missed. You can book a new time if you’d still like to talk.',
		inactiveNote: 'This appointment is no longer active.',
		status: {
			confirmed: 'Confirmed',
			reminded: 'Confirmed',
			activated: 'Starting now',
			in_progress: 'In progress',
			completed: 'Completed',
			cancelled: 'Cancelled',
			no_show: 'Missed',
			expired: 'Expired'
		}
	},
	flow: {
		sessionErrorRetryLater: 'We could not start a session. Please try again later.',
		sessionErrorRetry: 'We could not start a session. Please try again.',
		slotTaken: 'That time was just taken. Please choose another.',
		loadingManage: 'Loading your appointment…',
		rescheduling: 'Rescheduling your appointment…',
		generic: 'Something went wrong. Please try again.',
		leadTime: 'That time is too soon to book. Please choose a later time.',
		horizon: 'That time is too far out to book. Please choose a closer time.',
		workingHours: 'That time is outside our working hours. Please choose another.',
		holiday: 'We’re closed that day. Please choose another time.',
		cancellationLead: 'It’s too close to the appointment to cancel online. Please contact us.',
		agentNotAssigned: 'That time is no longer available. Please choose another.',
		tokenInvalid: 'This link has expired. Please request a new one.',
		notFound: 'We couldn’t find this appointment. The link may have expired.',
		rateLimitedSeconds: (seconds) =>
			`Too many attempts. Please try again in about ${seconds} seconds.`,
		rateLimited: 'Too many attempts. Please try again shortly.',
		validation: 'That time isn’t available. Please choose another.'
	},
	entry: {
		title: 'We’re closed right now',
		subtitle: 'Book an appointment and we’ll connect with you at a time that works.',
		cta: 'Book an appointment'
	}
};

const de: WidgetStrings = {
	picker: {
		heading: 'Wählen Sie eine Uhrzeit',
		loading: 'Verfügbare Zeiten werden geladen…',
		error: 'Verfügbare Zeiten konnten nicht geladen werden. Bitte versuchen Sie es erneut.',
		empty: (days) =>
			`In den nächsten ${days} Tagen sind keine Zeiten verfügbar. Bitte schauen Sie später noch einmal vorbei.`,
		zoneLabel: (zone) => `Zeiten angezeigt in ${zone}`,
		daysAriaLabel: 'Verfügbare Tage',
		timesAriaLabel: 'Verfügbare Zeiten'
	},
	form: {
		heading: 'Ihre Daten',
		nameLabel: 'Name',
		emailLabel: 'E-Mail',
		phoneLabel: 'Telefon',
		notesLabel: 'Möchten Sie uns noch etwas mitteilen?',
		back: 'Zurück',
		submit: 'Termin buchen',
		submitting: 'Wird gebucht…',
		errorName: 'Bitte geben Sie Ihren Namen ein.',
		errorContactField: 'Geben Sie eine E-Mail oder Telefonnummer an, damit wir bestätigen können.',
		errorContactJoint: 'Mindestens eine Kontaktmöglichkeit ist erforderlich.',
		errorEmail: 'Bitte geben Sie eine gültige E-Mail-Adresse ein.',
		errorPhone: 'Verwenden Sie das internationale Format, z. B. +15551234567.',
		errorNotes: (max) => `Bitte halten Sie die Notizen unter ${max} Zeichen.`
	},
	confirmation: {
		title: 'Termin bestätigt',
		withQueue: (queueName) => `mit ${queueName}`,
		addToCalendar: 'Zum Kalender hinzufügen',
		manage: 'Termin verwalten',
		icsTitle: (queueName) => `Termin mit ${queueName}`,
		icsTitleNoQueue: 'Termin'
	},
	manage: {
		heading: 'Ihr Termin',
		reschedule: 'Verschieben',
		cancel: 'Termin stornieren',
		cancelling: 'Wird storniert…',
		tooLateHint:
			'Es ist zu kurz vor dem Termin, um online zu stornieren. Bitte kontaktieren Sie uns, falls Sie nicht teilnehmen können.',
		activatedNote:
			'Es ist Zeit für Ihren Termin — ein Mitarbeiter wird Sie zur vereinbarten Zeit kontaktieren. Bitte halten Sie diese Seite oder Ihren ursprünglichen Buchungslink bereit.',
		cancelledNote: 'Dieser Termin wurde storniert.',
		bookAgain: 'Andere Zeit buchen',
		noShowNote:
			'Dieser Termin wurde als verpasst markiert. Sie können eine neue Zeit buchen, wenn Sie weiterhin sprechen möchten.',
		inactiveNote: 'Dieser Termin ist nicht mehr aktiv.',
		status: {
			confirmed: 'Bestätigt',
			reminded: 'Bestätigt',
			activated: 'Beginnt jetzt',
			in_progress: 'Läuft',
			completed: 'Abgeschlossen',
			cancelled: 'Storniert',
			no_show: 'Verpasst',
			expired: 'Abgelaufen'
		}
	},
	flow: {
		sessionErrorRetryLater:
			'Wir konnten keine Sitzung starten. Bitte versuchen Sie es später erneut.',
		sessionErrorRetry: 'Wir konnten keine Sitzung starten. Bitte versuchen Sie es erneut.',
		slotTaken: 'Diese Zeit wurde gerade vergeben. Bitte wählen Sie eine andere.',
		loadingManage: 'Ihr Termin wird geladen…',
		rescheduling: 'Ihr Termin wird verschoben…',
		generic: 'Etwas ist schiefgelaufen. Bitte versuchen Sie es erneut.',
		leadTime: 'Diese Zeit ist zu kurzfristig. Bitte wählen Sie eine spätere Zeit.',
		horizon: 'Diese Zeit liegt zu weit in der Zukunft. Bitte wählen Sie eine nähere Zeit.',
		workingHours:
			'Diese Zeit liegt außerhalb unserer Öffnungszeiten. Bitte wählen Sie eine andere.',
		holiday: 'An diesem Tag haben wir geschlossen. Bitte wählen Sie eine andere Zeit.',
		cancellationLead:
			'Es ist zu kurz vor dem Termin, um online zu stornieren. Bitte kontaktieren Sie uns.',
		agentNotAssigned: 'Diese Zeit ist nicht mehr verfügbar. Bitte wählen Sie eine andere.',
		tokenInvalid: 'Dieser Link ist abgelaufen. Bitte fordern Sie einen neuen an.',
		notFound: 'Wir konnten diesen Termin nicht finden. Der Link ist möglicherweise abgelaufen.',
		rateLimitedSeconds: (seconds) =>
			`Zu viele Versuche. Bitte versuchen Sie es in etwa ${seconds} Sekunden erneut.`,
		rateLimited: 'Zu viele Versuche. Bitte versuchen Sie es in Kürze erneut.',
		validation: 'Diese Zeit ist nicht verfügbar. Bitte wählen Sie eine andere.'
	},
	entry: {
		title: 'Wir haben gerade geschlossen',
		subtitle: 'Buchen Sie einen Termin und wir melden uns zu einer passenden Zeit bei Ihnen.',
		cta: 'Termin buchen'
	}
};

const BUNDLES: Record<WidgetLocale, WidgetStrings> = { en, de };

/**
 * Normalise an arbitrary locale tag (e.g. `"de-DE"`, `"DE"`, `navigator.language`)
 * to a supported `WidgetLocale`, defaulting to English.
 */
export function normalizeLocale(locale?: string | null): WidgetLocale {
	if (!locale) return 'en';
	const primary = locale.toLowerCase().split('-')[0];
	return primary === 'de' ? 'de' : 'en';
}

/**
 * Resolve the copy bundle for a locale tag. Unsupported locales fall back to
 * English. This is the single entry point every widget component uses.
 */
export function resolveStrings(locale?: string | null): WidgetStrings {
	return BUNDLES[normalizeLocale(locale)];
}
