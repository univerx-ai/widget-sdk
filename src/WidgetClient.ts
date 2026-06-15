import type {
	WidgetConfig,
	ResolvedWidgetConfigFull,
	PublicWidgetConfig,
	WidgetEvent,
	WidgetEventCallback,
	QueueTicket,
	QueueSessionReady,
	VideoHandoffStrategy,
	FormDefinition,
	WidgetThemePublic,
	WidgetBorderRadius,
	WidgetButtonShape
} from './types';
import { EventEmitter } from './events';
import { fetchWidgetConfig, initWidgetSession } from './validation';
import { WidgetBubble } from './components/WidgetBubble';
import { WidgetPanel } from './components/WidgetPanel';
import { PreCallForm } from './components/PreCallForm';
import { QueuePosition } from './components/QueuePosition';
import { VideoHandoff } from './components/VideoHandoff';
import { AppointmentFlow, type AppointmentFlowEvent } from './services/AppointmentFlow';
import {
	parseManageLink,
	stripTokenFromHistory,
	installNoReferrerMeta
} from './appointments/manageLink';
import { resolveStrings } from './i18n';

const DEFAULT_API_URL = 'https://api.univerx.io';
const DEFAULT_POSITION = 'bottom-right' as const;
const DEFAULT_PRIMARY_COLOR = '#4F46E5';
const DEFAULT_GREETING = 'Hi there! How can we help you?';
const DEFAULT_VIDEO_HANDOFF: VideoHandoffStrategy = 'new-tab';
const DEFAULT_FONT_FAMILY = 'system';
const DEFAULT_BORDER_RADIUS: WidgetBorderRadius = 'md';
const DEFAULT_BUTTON_SHAPE: WidgetButtonShape = 'rounded';
const DEFAULT_DARK_MODE = false;

const VISITOR_ID_KEY = 'univerx_widget_visitor_id';

/** Resolve the widget copy locale: explicit config < browser language < English. */
function resolveLocale(configured?: string): string {
	if (configured) return configured;
	if (typeof navigator !== 'undefined' && navigator.language) return navigator.language;
	return 'en';
}

/** Singleton instance reference */
let instance: WidgetClient | null = null;

/** Widget UI flow states */
type WidgetView =
	| 'greeting'
	| 'form'
	| 'queue'
	| 'handoff'
	| 'call-active'
	| 'appointment-entry'
	| 'appointment-booking'
	| 'appointment-manage';

type UserConfig = WidgetConfig & { videoHandoff?: VideoHandoffStrategy };

/**
 * Layer SDK defaults < server theme < explicit user overrides into the resolved
 * config. `userConfig.primaryColor ?? serverTheme?.primary_color ?? DEFAULT`
 * deliberately keeps the three tiers distinct — collapsing them would let an
 * explicit user value lose to the server.
 */
function resolveConfig(
	userConfig: UserConfig,
	serverTheme: WidgetThemePublic | null
): ResolvedWidgetConfigFull {
	return {
		widgetKey: userConfig.widgetKey,
		apiUrl: userConfig.apiUrl ?? DEFAULT_API_URL,
		position: userConfig.position ?? DEFAULT_POSITION,
		greeting: userConfig.greeting ?? DEFAULT_GREETING,
		primaryColor: userConfig.primaryColor ?? serverTheme?.primary_color ?? DEFAULT_PRIMARY_COLOR,
		fontFamily: serverTheme?.font_family ?? DEFAULT_FONT_FAMILY,
		borderRadius: serverTheme?.border_radius ?? DEFAULT_BORDER_RADIUS,
		buttonShape: serverTheme?.spacing ?? DEFAULT_BUTTON_SHAPE,
		darkMode: serverTheme?.dark_mode ?? DEFAULT_DARK_MODE,
		videoHandoff: userConfig.videoHandoff ?? DEFAULT_VIDEO_HANDOFF,
		locale: resolveLocale(userConfig.locale)
	};
}

/**
 * Read or generate a stable visitor ID. Falls back to an in-memory ID when
 * `localStorage` is unavailable (private mode, sandboxed iframe).
 */
function getOrCreateVisitorId(): string {
	try {
		const stored = window.localStorage.getItem(VISITOR_ID_KEY);
		if (stored) return stored;
		const fresh =
			typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
				? crypto.randomUUID()
				: `v_${Math.random().toString(36).slice(2)}_${Date.now()}`;
		window.localStorage.setItem(VISITOR_ID_KEY, fresh);
		return fresh;
	} catch {
		return `v_${Math.random().toString(36).slice(2)}_${Date.now()}`;
	}
}

export class WidgetClient {
	private userConfig: UserConfig;
	private config: ResolvedWidgetConfigFull;
	private emitter: EventEmitter;
	private bubble: WidgetBubble | null = null;
	private panel: WidgetPanel | null = null;
	private container: HTMLElement | null = null;
	private initialized = false;
	private isOpen = false;
	private currentView: WidgetView = 'greeting';

	private widgetConfig: PublicWidgetConfig | null = null;
	private sessionToken: string | null = null;
	private sessionTokenPromise: Promise<string | null> | null = null;

	/** In-memory self-service context resolved from a manage link (CS-13 §3). */
	private manageContext: { id: string; accessToken: string } | null = null;

	// Flow components
	private preCallForm: PreCallForm | null = null;
	private queuePosition: QueuePosition | null = null;
	private videoHandoff: VideoHandoff | null = null;
	private appointmentFlow: AppointmentFlow | null = null;

	constructor(config: UserConfig) {
		if (!config.widgetKey) {
			console.warn('Univerx widget: widgetKey is required');
		}

		if (instance) {
			console.warn('Univerx widget: an instance already exists — destroying previous instance');
			instance.destroy();
		}

		this.userConfig = config;
		this.config = resolveConfig(config, null);
		this.emitter = new EventEmitter();
		instance = this;
	}

	/** Initialize the widget: fetch the public config and render UI */
	async init(): Promise<void> {
		if (this.initialized) {
			console.warn('Univerx widget: already initialized');
			return;
		}

		if (!this.config.widgetKey) {
			console.warn('Univerx widget: cannot initialize without widgetKey');
			return;
		}

		// Fetch public config — bail (without mounting the bubble) on any error
		const result = await fetchWidgetConfig(this.config.apiUrl, this.config.widgetKey);
		if (!result.ok) {
			if (result.reason === 'inactive' || result.reason === 'maintenance') {
				console.warn(`Univerx widget: ${result.reason} — bubble suppressed`);
			} else {
				console.error(`Univerx widget: cannot load config (${result.reason})`);
			}
			return;
		}
		this.widgetConfig = result.config;

		// Layer the server theme between SDK defaults and user overrides before
		// constructing any UI — components capture `this.config` by reference at
		// construction time.
		this.config = resolveConfig(this.userConfig, result.config.theme);

		// Create container element
		this.container = document.createElement('div');
		this.container.id = 'univerx-widget-root';
		document.body.appendChild(this.container);

		// Create bubble
		this.bubble = new WidgetBubble(this.config, () => this.toggle());
		this.bubble.mount(this.container);

		// Create panel — pull display fields from the public config
		const branding = this.widgetConfig.branding;
		const logoUrl = typeof branding.logoUrl === 'string' ? branding.logoUrl : undefined;
		this.panel = new WidgetPanel(this.config, {
			widgetName: this.widgetConfig.name,
			logoUrl
		});
		this.panel.mount(this.container);

		// Listen for close events from the panel's close button
		this.container.addEventListener('univerx-close', () => this.close());

		// Listen for queue position events from QueuePosition component
		this.container.addEventListener('univerx-queue-position', ((e: CustomEvent) => {
			this.dispatchWidgetEvent('queue:position', e.detail);
		}) as EventListener);

		// Self-service manage link: if the page was opened at
		// `/appointments/{id}/manage?token=…`, resolve the context, scrub the
		// token from the URL/back-stack, and route straight into the manage view.
		const manage = parseManageLink(window.location);
		if (manage) {
			this.manageContext = manage;
			stripTokenFromHistory();
			installNoReferrerMeta();
		}

		this.initialized = true;
		this.emitter.emit('ready');

		// A manage link is a dedicated re-entry point — open immediately.
		if (this.manageContext) this.open();
	}

	/** Remove the widget from the page and clean up */
	destroy(): void {
		this.cleanupFlowComponents();
		this.bubble?.unmount();
		this.panel?.unmount();
		this.container?.remove();

		this.bubble = null;
		this.panel = null;
		this.container = null;
		this.initialized = false;
		this.isOpen = false;
		this.currentView = 'greeting';
		this.widgetConfig = null;
		this.sessionToken = null;
		this.sessionTokenPromise = null;
		this.manageContext = null;
		this.emitter.removeAll();

		if (instance === this) {
			instance = null;
		}
	}

	/** Open the widget panel */
	open(): void {
		if (!this.initialized) return;
		if (this.isOpen) return;

		this.isOpen = true;
		this.panel?.show();
		this.bubble?.setActive(true);
		this.emitter.emit('open');
		this.dispatchWidgetEvent('widget:open');

		// On first open, transition to the appropriate first view.
		if (this.currentView === 'greeting') {
			if (this.manageContext) {
				this.showAppointmentManage(this.manageContext);
			} else {
				this.showForm();
			}
		}
	}

	/** Close the widget panel */
	close(): void {
		if (!this.initialized) return;
		if (!this.isOpen) return;

		this.isOpen = false;
		this.panel?.hide();
		this.bubble?.setActive(false);
		this.emitter.emit('close');
		this.dispatchWidgetEvent('widget:close');
	}

	/** Toggle the widget panel open/closed */
	private toggle(): void {
		if (this.isOpen) {
			this.close();
		} else {
			this.open();
		}
	}

	/** Subscribe to a widget event */
	on(event: WidgetEvent, callback: WidgetEventCallback): void {
		this.emitter.on(event, callback);
	}

	/** Unsubscribe from a widget event */
	off(event: WidgetEvent, callback: WidgetEventCallback): void {
		this.emitter.off(event, callback);
	}

	/** Update the notification badge count */
	setBadge(count: number): void {
		this.bubble?.setBadge(count);
	}

	/**
	 * Lazily fetch (and cache) the widget session token. C10/C12 callers use
	 * this to authenticate join/cancel/SSE requests.
	 */
	private getSessionToken = async (): Promise<string | null> => {
		if (this.sessionToken) return this.sessionToken;
		if (this.sessionTokenPromise) return this.sessionTokenPromise;
		this.sessionTokenPromise = initWidgetSession(
			this.config.apiUrl,
			this.config.widgetKey,
			getOrCreateVisitorId()
		).then((t) => {
			this.sessionToken = t;
			this.sessionTokenPromise = null;
			return t;
		});
		return this.sessionTokenPromise;
	};

	// --- Flow management ---

	private resolveFormDefinition(): FormDefinition | null {
		const schema = this.widgetConfig?.precall_form?.schema;
		if (!schema || !Array.isArray(schema.fields)) return null;
		return schema;
	}

	private showForm(): void {
		const body = this.panel?.getBodyContainer();
		if (!body) return;

		this.cleanupFlowComponents();
		body.textContent = '';
		body.style.justifyContent = 'flex-start';

		this.currentView = 'form';

		const formDef = this.resolveFormDefinition();
		if (!formDef) {
			body.textContent = 'No pre-call form configured for this widget.';
			return;
		}

		this.preCallForm = new PreCallForm(
			this.config,
			formDef,
			this.getSessionToken,
			(ticket: QueueTicket) => {
				this.dispatchWidgetEvent('form:submit');
				this.dispatchWidgetEvent('queue:join');
				this.showQueuePosition(ticket);
			},
			(queueId: string) => {
				// Queue closed after-hours with callback → offer appointment booking.
				this.showAppointmentEntry(queueId);
			}
		);
		this.preCallForm.mount(body);
	}

	private showQueuePosition(ticket: QueueTicket): void {
		const body = this.panel?.getBodyContainer();
		if (!body) return;

		this.cleanupFlowComponents();
		body.textContent = '';
		body.style.justifyContent = 'center';

		this.currentView = 'queue';
		this.queuePosition = new QueuePosition(
			this.config,
			ticket,
			this.getSessionToken,
			(session: QueueSessionReady) => {
				this.showVideoHandoff(session);
			},
			() => {
				this.dispatchWidgetEvent('queue:leave');
				this.showForm();
			}
		);
		this.queuePosition.mount(body);
	}

	private showVideoHandoff(session: QueueSessionReady): void {
		const body = this.panel?.getBodyContainer();
		if (!body) return;

		this.cleanupFlowComponents();
		body.textContent = '';
		body.style.justifyContent = 'center';

		this.currentView = 'handoff';
		this.videoHandoff = new VideoHandoff(
			this.config,
			session,
			() => {
				this.currentView = 'call-active';
				this.dispatchWidgetEvent('call:start');
			},
			() => {
				this.dispatchWidgetEvent('call:end');
				this.showForm();
			}
		);
		this.videoHandoff.mount(body);
	}

	// --- Appointment booking (CS-13) ---

	/**
	 * After-hours entrypoint: the queue is closed with `after_hours_action =
	 * 'callback'`, so offer appointment booking instead of dead-ending. This is
	 * the documented trigger — the only appointments signal that reaches the
	 * widget (the public widget config carries no `appointments_enabled` flag).
	 */
	private showAppointmentEntry(queueId: string): void {
		const body = this.panel?.getBodyContainer();
		if (!body) return;

		this.cleanupFlowComponents();
		body.textContent = '';
		body.style.justifyContent = 'center';
		this.currentView = 'appointment-entry';
		this.dispatchWidgetEvent('appointment:available', { queueId });

		const strings = resolveStrings(this.config.locale).entry;

		const wrap = document.createElement('div');
		wrap.style.display = 'flex';
		wrap.style.flexDirection = 'column';
		wrap.style.gap = '16px';
		wrap.style.alignItems = 'center';
		wrap.style.textAlign = 'center';

		const title = document.createElement('div');
		title.style.fontSize = '16px';
		title.style.fontWeight = '600';
		title.style.color = 'var(--ux-fg, #111827)';
		title.textContent = strings.title;
		wrap.appendChild(title);

		const sub = document.createElement('div');
		sub.style.fontSize = '14px';
		sub.style.color = 'var(--ux-body-fg, #6B7280)';
		sub.textContent = strings.subtitle;
		wrap.appendChild(sub);

		const btn = document.createElement('button');
		btn.type = 'button';
		btn.textContent = strings.cta;
		btn.style.padding = '10px 16px';
		btn.style.border = 'none';
		btn.style.borderRadius = 'var(--ux-button-radius, 8px)';
		btn.style.color = '#fff';
		btn.style.fontSize = '14px';
		btn.style.fontWeight = '600';
		btn.style.cursor = 'pointer';
		btn.style.background = this.config.primaryColor;
		btn.addEventListener('click', () => this.showAppointmentBooking(queueId));
		wrap.appendChild(btn);

		body.appendChild(wrap);
	}

	private showAppointmentBooking(queueId: string): void {
		const body = this.panel?.getBodyContainer();
		if (!body) return;

		this.cleanupFlowComponents();
		body.textContent = '';
		body.style.justifyContent = 'flex-start';
		this.currentView = 'appointment-booking';

		this.appointmentFlow = new AppointmentFlow(this.config, {
			apiUrl: this.config.apiUrl,
			queueId,
			getWidgetToken: this.getSessionToken,
			locale: this.config.locale,
			emit: (event: AppointmentFlowEvent, detail: unknown) =>
				this.dispatchWidgetEvent(event, detail)
		});
		this.appointmentFlow.mount(body);
	}

	private showAppointmentManage(ctx: { id: string; accessToken: string }): void {
		const body = this.panel?.getBodyContainer();
		if (!body) return;

		this.cleanupFlowComponents();
		body.textContent = '';
		body.style.justifyContent = 'flex-start';
		this.currentView = 'appointment-manage';

		this.appointmentFlow = new AppointmentFlow(this.config, {
			apiUrl: this.config.apiUrl,
			queueId: this.widgetConfig?.queue_id ?? '',
			getWidgetToken: this.getSessionToken,
			locale: this.config.locale,
			emit: (event: AppointmentFlowEvent, detail: unknown) =>
				this.dispatchWidgetEvent(event, detail)
		});
		this.appointmentFlow.mountManage(body, ctx);
	}

	private cleanupFlowComponents(): void {
		this.preCallForm?.unmount();
		this.preCallForm = null;
		this.queuePosition?.unmount();
		this.queuePosition = null;
		this.videoHandoff?.unmount();
		this.videoHandoff = null;
		this.appointmentFlow?.destroy();
		this.appointmentFlow = null;
	}

	/** Dispatch an event both via the emitter and as a CustomEvent on document */
	private dispatchWidgetEvent(event: WidgetEvent, detail?: unknown): void {
		this.emitter.emit(event, detail);
		document.dispatchEvent(new CustomEvent(event, { detail }));
	}
}
