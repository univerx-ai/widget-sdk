import type { ResolvedWidgetConfig } from '../types';
import type { TimeSlot } from '../appointments/types';
import { dayKeyInZone, formatDayLabel, formatTimeInZone, formatZoneLabel } from '../datetime';
import { resolveStrings, type WidgetStrings } from '../i18n';
import { applyAppointmentTheme, APPOINTMENT_BASE_CSS } from './appointmentStyles';

/** Callback fired when the customer picks an available slot. */
type SlotSelectCallback = (slot: TimeSlot) => void;

/** Options for the slot picker. `timezone` is the rendering zone (CS-03 §7). */
export interface SlotPickerOptions {
	/**
	 * IANA timezone to GROUP and RENDER slots in. `TimeSlot` carries no zone, so
	 * this must be supplied — the queue zone if known, else the customer's
	 * browser zone — and the SAME zone is sent back as the booking `timezone`.
	 */
	timezone: string;
	/** Horizon length (days) for the empty-state copy. Defaults to 30. */
	horizonDays?: number;
	/** Display locale for labels. Defaults to the widget's English baseline. */
	locale?: string;
}

type PickerState = 'loading' | 'error' | 'ready';

interface DayGroup {
	/** Sortable `YYYY-MM-DD` key in the rendering zone. */
	key: string;
	/** First instant of the day (anchors the day label + zone label). */
	anchorIso: string;
	slots: TimeSlot[];
}

const PICKER_CSS = `
  ${APPOINTMENT_BASE_CSS}

  .ux-days {
    display: flex;
    gap: 8px;
    overflow-x: auto;
    padding-bottom: 4px;
  }

  .ux-day {
    flex: 0 0 auto;
    padding: 8px 12px;
    border: 1px solid var(--ux-form-border, #D1D5DB);
    border-radius: var(--ux-control-radius, 8px);
    background: var(--ux-surface, #fff);
    color: var(--ux-body-fg, #374151);
    font-size: 13px;
    font-weight: 500;
    cursor: pointer;
    white-space: nowrap;
    transition: border-color 0.15s ease, background 0.15s ease;
  }
  .ux-day[aria-selected="true"] {
    border-color: var(--ux-primary);
    background: var(--ux-primary-alpha);
    color: var(--ux-fg, #111827);
  }
  .ux-day:focus-visible {
    outline: 2px solid var(--ux-primary);
    outline-offset: 2px;
  }

  .ux-times {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 8px;
  }

  .ux-time {
    padding: 10px 6px;
    border: 1px solid var(--ux-form-border, #D1D5DB);
    border-radius: var(--ux-control-radius, 8px);
    background: var(--ux-surface, #fff);
    color: var(--ux-fg, #111827);
    font-size: 14px;
    font-weight: 500;
    cursor: pointer;
    transition: border-color 0.15s ease, background 0.15s ease;
  }
  .ux-time:hover:not(:disabled) {
    border-color: var(--ux-primary);
  }
  .ux-time:focus-visible {
    outline: 2px solid var(--ux-primary);
    outline-offset: 2px;
  }
  .ux-time:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
`;

/**
 * Customer-facing slot picker. Given `TimeSlot[]` from `listSlots`, it groups
 * them by calendar day in the configured `timezone`, renders a day selector +
 * a grid of times for the chosen day, and fires `onSelect(slot)`.
 *
 * Framework-free vanilla TS (closed Shadow DOM), matching the existing widget
 * components (`PreCallForm`, `QueuePosition`). The parent (CS-13) drives state:
 * `setLoading()` while fetching, `setSlots(slots)` on success, `setError()` on
 * failure.
 *
 * Capacity is NEVER surfaced as a raw count (CS-12): slots with
 * `available_capacity <= 0` are simply non-selectable; the rest are "available".
 */
export class AppointmentSlotPicker {
	private host: HTMLElement | null = null;
	private shadow: ShadowRoot | null = null;
	private readonly config: ResolvedWidgetConfig;
	private readonly options: Required<Omit<SlotPickerOptions, 'locale'>> & { locale?: string };
	private readonly onSelect: SlotSelectCallback;
	private readonly strings: WidgetStrings;

	private state: PickerState = 'loading';
	private errorMessage: string | null = null;
	private days: DayGroup[] = [];
	private selectedDayKey: string | null = null;

	constructor(
		config: ResolvedWidgetConfig,
		options: SlotPickerOptions,
		onSelect: SlotSelectCallback
	) {
		this.config = config;
		this.onSelect = onSelect;
		this.options = {
			timezone: options.timezone,
			horizonDays: options.horizonDays ?? 30,
			locale: options.locale
		};
		this.strings = resolveStrings(options.locale);
	}

	mount(container: HTMLElement): void {
		this.host = document.createElement('div');
		this.shadow = this.host.attachShadow({ mode: 'closed' });

		const style = document.createElement('style');
		style.textContent = PICKER_CSS;
		this.shadow.appendChild(style);

		applyAppointmentTheme(this.host, this.config);

		container.appendChild(this.host);
		this.render();
	}

	unmount(): void {
		this.host?.remove();
		this.host = null;
		this.shadow = null;
	}

	/** Enter the loading state (parent is fetching slots). */
	setLoading(): void {
		this.state = 'loading';
		this.errorMessage = null;
		this.render();
	}

	/** Enter the error state with an optional message. */
	setError(message?: string): void {
		this.state = 'error';
		this.errorMessage = message ?? null;
		this.render();
	}

	/** Provide the fetched slots. Groups by day in the rendering zone. */
	setSlots(slots: TimeSlot[]): void {
		this.days = this.groupByDay(slots);
		// Keep the current day selected if it still exists, else pick the first.
		if (!this.selectedDayKey || !this.days.some((d) => d.key === this.selectedDayKey)) {
			this.selectedDayKey = this.days[0]?.key ?? null;
		}
		this.state = 'ready';
		this.errorMessage = null;
		this.render();
	}

	private groupByDay(slots: TimeSlot[]): DayGroup[] {
		const byKey = new Map<string, DayGroup>();
		// Sort by instant first so each day's slots come out chronological.
		const sorted = [...slots].sort((a, b) => a.starts_at.localeCompare(b.starts_at));
		for (const slot of sorted) {
			const key = dayKeyInZone(slot.starts_at, this.options.timezone);
			let group = byKey.get(key);
			if (!group) {
				group = { key, anchorIso: slot.starts_at, slots: [] };
				byKey.set(key, group);
			}
			group.slots.push(slot);
		}
		return [...byKey.values()].sort((a, b) => a.key.localeCompare(b.key));
	}

	private render(): void {
		if (!this.shadow) return;
		const existing = this.shadow.querySelector('.ux-appt');
		existing?.remove();

		const root = document.createElement('div');
		root.className = 'ux-appt';

		const heading = document.createElement('div');
		heading.className = 'ux-appt-heading';
		heading.textContent = this.strings.picker.heading;
		root.appendChild(heading);

		if (this.state === 'loading') {
			root.appendChild(this.renderStatus('spinner', this.strings.picker.loading));
			this.shadow.appendChild(root);
			return;
		}

		if (this.state === 'error') {
			root.appendChild(this.renderStatus('text', this.errorMessage ?? this.strings.picker.error));
			this.shadow.appendChild(root);
			return;
		}

		if (this.days.length === 0) {
			root.appendChild(
				this.renderStatus('text', this.strings.picker.empty(this.options.horizonDays))
			);
			this.shadow.appendChild(root);
			return;
		}

		// Timezone label — always shown so the customer knows the zone.
		const zoneEl = document.createElement('div');
		zoneEl.className = 'ux-appt-zone';
		zoneEl.textContent = this.strings.picker.zoneLabel(
			formatZoneLabel(this.options.timezone, this.days[0].anchorIso)
		);
		root.appendChild(zoneEl);

		root.appendChild(this.renderDaySelector());
		root.appendChild(this.renderTimes());

		this.shadow.appendChild(root);
	}

	private renderStatus(kind: 'spinner' | 'text', text: string): HTMLElement {
		const wrap = document.createElement('div');
		wrap.className = 'ux-status';
		wrap.setAttribute('role', 'status');
		wrap.setAttribute('aria-live', 'polite');
		if (kind === 'spinner') {
			const sp = document.createElement('div');
			sp.className = 'ux-status-spinner';
			wrap.appendChild(sp);
		}
		const msg = document.createElement('div');
		msg.textContent = text;
		wrap.appendChild(msg);
		return wrap;
	}

	private renderDaySelector(): HTMLElement {
		const tablist = document.createElement('div');
		tablist.className = 'ux-days';
		tablist.setAttribute('role', 'tablist');
		tablist.setAttribute('aria-label', this.strings.picker.daysAriaLabel);

		for (const day of this.days) {
			const btn = document.createElement('button');
			btn.type = 'button';
			btn.className = 'ux-day';
			btn.setAttribute('role', 'tab');
			const selected = day.key === this.selectedDayKey;
			btn.setAttribute('aria-selected', selected ? 'true' : 'false');
			btn.tabIndex = selected ? 0 : -1;
			btn.textContent = formatDayLabel(day.anchorIso, this.options.timezone, this.options.locale);
			btn.addEventListener('click', () => {
				if (this.selectedDayKey === day.key) return;
				this.selectedDayKey = day.key;
				this.render();
			});
			tablist.appendChild(btn);
		}
		return tablist;
	}

	private renderTimes(): HTMLElement {
		const grid = document.createElement('div');
		grid.className = 'ux-times';
		grid.setAttribute('role', 'tabpanel');
		grid.setAttribute('aria-label', this.strings.picker.timesAriaLabel);

		const day = this.days.find((d) => d.key === this.selectedDayKey);
		for (const slot of day?.slots ?? []) {
			const available = slot.available_capacity > 0;
			const btn = document.createElement('button');
			btn.type = 'button';
			btn.className = 'ux-time';
			btn.textContent = formatTimeInZone(
				slot.starts_at,
				this.options.timezone,
				this.options.locale
			);
			if (!available) {
				btn.disabled = true;
				btn.setAttribute('aria-disabled', 'true');
			} else {
				btn.addEventListener('click', () => this.onSelect(slot));
			}
			grid.appendChild(btn);
		}
		return grid;
	}
}
