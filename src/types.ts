/** Position of the widget bubble on the host page */
export type WidgetPosition = 'bottom-right' | 'bottom-left';

/** Configuration passed to WidgetClient constructor */
export interface WidgetConfig {
	/** Public widget key from the Univerx admin panel (`wk_…`). */
	widgetKey: string;
	/** Base URL for the Univerx API (defaults to https://api.univerx.io) */
	apiUrl?: string;
	/** Screen corner where the bubble appears */
	position?: WidgetPosition;
	/** Greeting text shown when widget opens */
	greeting?: string;
	/** Primary brand color (CSS color value) */
	primaryColor?: string;
	/**
	 * BCP-47 locale tag for widget copy (e.g. `"de"`, `"de-DE"`). Unsupported
	 * locales fall back to English. Defaults to the visitor's `navigator.language`,
	 * else English. See `i18n.ts` for the supported set.
	 */
	locale?: string;
}

/** Resolved config with defaults applied */
export interface ResolvedWidgetConfig {
	widgetKey: string;
	apiUrl: string;
	position: WidgetPosition;
	greeting: string;
	primaryColor: string;
	fontFamily: string;
	borderRadius: WidgetBorderRadius;
	buttonShape: WidgetButtonShape;
	darkMode: boolean;
	/** Resolved BCP-47 locale tag for widget copy + date formatting. */
	locale: string;
}

/** Video handoff strategy */
export type VideoHandoffStrategy = 'embedded' | 'new-tab';

/** Extended widget config with video handoff strategy */
export interface WidgetConfigFull extends WidgetConfig {
	/** Video handoff strategy (default: 'new-tab') */
	videoHandoff?: VideoHandoffStrategy;
}

/** Resolved full config with defaults applied */
export interface ResolvedWidgetConfigFull extends ResolvedWidgetConfig {
	videoHandoff: VideoHandoffStrategy;
}

// --- Public widget config (wire shape from `GET /api/v1/public/widgets/{key}/config`) ---

export type WidgetBorderRadius = 'none' | 'sm' | 'md' | 'lg' | 'full';
export type WidgetButtonShape = 'rounded' | 'square' | 'pill';

/** Public theme block returned by the widget config endpoint. */
export interface WidgetThemePublic {
	primary_color?: string;
	font_family?: string;
	border_radius?: WidgetBorderRadius;
	spacing?: WidgetButtonShape;
	dark_mode?: boolean;
}

/** Public settings block (theme/UX flags). The pre-call form lives on the
 * top-level `precall_form` field of [`PublicWidgetConfig`], not in here. */
export interface WidgetSettings {
	[k: string]: unknown;
}

/** Published pre-call form schema. Mirrors backend `PublicFormSchema`
 * (`crates/core/src/form.rs`): the actual field list lives under `schema`. */
export interface PublicFormSchemaWire {
	template_id: string;
	version: number;
	schema: FormDefinition;
}

/** Wire shape returned by `GET /api/v1/public/widgets/{key}/config` */
export interface PublicWidgetConfig {
	widget_id: string;
	name: string;
	status: 'active' | 'inactive' | 'maintenance';
	theme: WidgetThemePublic;
	branding: Record<string, unknown>;
	settings: WidgetSettings;
	queue_id: string | null;
	precall_form?: PublicFormSchemaWire;
	config_version: number;
}

/** Wire shape returned by `POST /api/v1/public/widgets/init` */
export interface InitSessionResponse {
	token: string;
}

/** Wire shape returned by `POST /api/v1/public/widget/queue/join` */
export interface TicketCreatedDto {
	ticket_id: string;
	ticket_number: number;
	position: number;
	estimated_wait_seconds: number | null;
}

/** camelCase domain alias for internal use (the public DTO above is the wire shape) */
export interface QueueTicket {
	ticketId: string;
	ticketNumber: number;
	position: number;
	estimatedWaitSeconds: number | null;
}

// --- Form types ---

/**
 * Supported form field types.
 *
 * Mirrors backend `FormFieldType` (PascalCase via serde default; see
 * `crates/core/src/form.rs`) and `src/lib/types/form.ts::FieldType`.
 */
export type FormFieldType =
	| 'Text'
	| 'FirstName'
	| 'LastName'
	| 'Email'
	| 'Phone'
	| 'Company'
	| 'Dropdown'
	| 'Radio'
	| 'Checkbox'
	| 'Textarea'
	| 'Consent'
	| 'Number'
	| 'Date'
	| 'Rating'
	| 'File'
	| 'MultiSelect';

/** Validation rules for a form field — mirrors backend `FieldValidation`. */
export interface FormFieldValidation {
	min_length?: number;
	max_length?: number;
	pattern?: string;
	pattern_message?: string;
	min_value?: number;
	max_value?: number;
}

/** Option for Dropdown, Radio, Checkbox, and MultiSelect fields. */
export interface FormFieldOption {
	value: string;
	label: string;
}

/** A single field in a form definition. Mirrors backend `FormField`. */
export interface FormFieldDefinition {
	id: string;
	field_type: FormFieldType;
	label: string;
	placeholder?: string;
	required?: boolean;
	order?: number;
	options?: FormFieldOption[];
	validation?: FormFieldValidation;
	consent_purpose?: string;
}

/**
 * Form definition. Mirrors backend `FormSchema` — no top-level id, no
 * submit-label (the SDK hardcodes "Join Queue").
 */
export interface FormDefinition {
	fields: FormFieldDefinition[];
}

/** Form submission data. Boolean is for Consent fields. */
export interface FormSubmissionData {
	[fieldId: string]: string | string[] | boolean;
}

// --- SSE event types ---

/**
 * SSE event: `session_ready` — the queue has matched the visitor with an
 * agent and the call is ready to start. `sessionId` is always present;
 * `sessionUrl` / `sessionToken` are populated once the video room and join
 * token have been provisioned by the backend.
 */
export interface QueueSessionReady {
	sessionId: string;
	sessionUrl?: string;
	sessionToken?: string;
}

/**
 * SSE event names emitted by the widget queue stream. Mirrors
 * `crates/core/src/realtime.rs::EventType::as_sse_event()` for the subset
 * the widget cares about.
 */
export type QueueSSEEventType =
	| 'connected'
	| 'queue_position'
	| 'ticket_status'
	| 'ticket_assigned'
	| 'ticket_completed'
	| 'ticket_cancelled'
	| 'ticket_expired'
	| 'session_ready';

/**
 * Payload bag for SSE events — discriminated by the event name at the call
 * site. Kept as `Record<string, unknown>` because the wire shape is owned by
 * the backend and changes there should not break the SDK's parser.
 */
export type QueueSSEPayload = Record<string, unknown>;

// --- Widget event system ---

/** Widget event names */
export type WidgetEvent =
	| 'open'
	| 'close'
	| 'ready'
	| 'error'
	| 'widget:open'
	| 'widget:close'
	| 'form:submit'
	| 'queue:join'
	| 'queue:position'
	| 'queue:leave'
	| 'call:start'
	| 'call:end'
	// Appointment booking flow (CS-13)
	| 'appointment:available'
	| 'appointment:booked'
	| 'appointment:cancelled'
	| 'appointment:rescheduled';

/** Event callback function */
export type WidgetEventCallback = (...args: unknown[]) => void;
