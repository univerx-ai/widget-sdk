// Appointment booking types for the widget SDK.
//
// These mirror the server's appointment DTOs byte-for-byte (field names are
// identical to the wire contract) but are kept LOCAL to the SDK: the widget
// bundle is standalone + tree-shakeable and must not import the app's
// generated types (`src/lib/types/api.generated.ts`). When the server schema
// changes, update these in lock-step.
//
// Source of truth (univerx-server, read-only):
//   crates/services/src/appointment/dto.rs
//   crates/services/src/appointment/availability.rs (TimeSlot)
//   crates/core/src/appointment.rs (AppointmentStatus)

/**
 * Appointment lifecycle status.
 * Mirror of server schema `AppointmentStatus` — keep in sync.
 *
 * Only `confirmed | reminded | activated | cancelled | no_show` are actually
 * reachable on a row today; `in_progress | completed | expired` have no server
 * writer (CS-02 finding). Typed in full for contract fidelity.
 */
export type AppointmentStatus =
	| 'confirmed'
	| 'reminded'
	| 'activated'
	| 'in_progress'
	| 'completed'
	| 'cancelled'
	| 'no_show'
	| 'expired';

/**
 * A bookable slot — a bare UTC instant pair plus remaining capacity. Carries
 * NO timezone; the widget renders/sends times in the customer's browser zone
 * (CS-03 §3/§7).
 *
 * Mirror of server schema `TimeSlot` — keep in sync.
 */
export interface TimeSlot {
	/** UTC ISO 8601 instant the slot begins. */
	starts_at: string;
	/** UTC ISO 8601 instant the slot ends. */
	ends_at: string;
	/** Remaining concurrent capacity at this slot (>= 1 when offered). */
	available_capacity: number;
}

/**
 * Input for `bookAppointment`. Mirror of server schema `BookAppointmentRequest`
 * — keep in sync. `widget_session_id` is intentionally omitted: the server
 * force-sets it from the widget JWT and ignores any client value
 * (widget_appointments.rs — anti-spoofing).
 *
 * Server CHECK enforces `customer_email IS NOT NULL OR customer_phone IS NOT
 * NULL`; at least one contact method must be supplied or the row is rejected
 * (CS-02 finding #8). Phone must be E.164 (`^\+[1-9]\d{6,14}$`). This type
 * keeps both optional to match the wire shape — the form layer (CS-12)
 * enforces "at least one".
 */
export interface BookAppointmentInput {
	queue_id: string;
	/** Optional pre-assignment to a specific agent. */
	assigned_agent_id?: string;
	/** UTC ISO 8601 instant — must equal a `TimeSlot.starts_at`. */
	starts_at: string;
	/** IANA timezone the customer books/sees reminders in (e.g. `Europe/Berlin`). */
	timezone: string;
	customer_name: string;
	customer_email?: string;
	/** E.164 phone, e.g. `+4915123456789`. */
	customer_phone?: string;
	notes?: string;
	metadata?: Record<string, unknown>;
}

/**
 * Result of a successful book OR reschedule. Mirror of server schema
 * `AppointmentBookedDto` — keep in sync.
 *
 * `reschedule` is a cancel-and-rebook: it returns a NEW `id` and a NEW
 * `access_token`; the previous token is dead afterwards (CS-02 finding #2).
 * The `access_token` is the customer's only self-service credential — treat it
 * as a secret (do not log, do not persist long-term).
 */
export interface AppointmentBooked {
	id: string;
	starts_at: string;
	ends_at: string;
	status: AppointmentStatus;
	/** Raw per-appointment access token — secret; in-memory only (CS-03 §7). */
	access_token: string;
}

/**
 * Full appointment detail returned by `getAppointment`. Mirror of server schema
 * `AppointmentDetailDto` — keep in sync.
 *
 * WARNING: the widget detail endpoint returns the COMPLETE internal DTO,
 * including `org_id`, `ticket_id`, `assigned_agent_id`, and internal `notes`
 * (CS-02 finding #6). Only the fields marked customer-safe below should be
 * rendered to the end user (enforced by CS-12/13). See `CUSTOMER_SAFE_FIELDS`.
 */
export interface AppointmentView {
	id: string;
	/** INTERNAL — do not render. */
	org_id: string;
	/** INTERNAL — do not render. */
	queue_id: string;
	/** INTERNAL — do not render. */
	assigned_agent_id?: string | null;
	/** Customer-safe. */
	starts_at: string;
	/** Customer-safe. */
	ends_at: string;
	/** Customer-safe — render times in this zone. */
	timezone: string;
	/** Customer-safe. */
	customer_name: string;
	/** Customer-safe. */
	customer_email?: string | null;
	/** Customer-safe. */
	customer_phone?: string | null;
	/** INTERNAL agent notes — do not render to the customer. */
	notes?: string | null;
	/** Customer-safe. */
	status: AppointmentStatus;
	/** INTERNAL — do not render. */
	ticket_id?: string | null;
	/** Customer-safe (informational). */
	cancelled_by?: string | null;
	/** Customer-safe (informational). */
	cancelled_reason?: string | null;
	/** INTERNAL. */
	created_at: string;
	/** INTERNAL. */
	updated_at: string;
}

/**
 * The subset of `AppointmentView` fields safe to render to the customer.
 * CS-12/13 must pick from this allow-list and never surface internal ids/notes.
 */
export const CUSTOMER_SAFE_FIELDS = [
	'id',
	'starts_at',
	'ends_at',
	'timezone',
	'customer_name',
	'customer_email',
	'customer_phone',
	'status',
	'cancelled_by',
	'cancelled_reason'
] as const satisfies ReadonlyArray<keyof AppointmentView>;

/** Query params for `listSlots`. Dates are calendar `YYYY-MM-DD` (NaiveDate). */
export interface SlotsParams {
	queue_id: string;
	/** Inclusive start calendar date, `YYYY-MM-DD`. */
	from: string;
	/** Inclusive end calendar date, `YYYY-MM-DD`. */
	to: string;
	/** Optional agent filter — excludes that agent's calendar busy intervals. */
	agent_id?: string;
}
