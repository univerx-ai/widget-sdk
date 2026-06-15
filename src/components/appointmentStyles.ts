// Shared theming + base styles for the appointment booking components
// (slot picker, booking form, confirmation). Keeps the three components
// visually consistent and DRY while staying framework-free vanilla TS.
//
// Reuses the same CSS-var hooks the existing widget components expose
// (`--ux-primary`, `--ux-control-radius`, `--ux-form-*`, dark-mode vars) so a
// host-page theme / admin preset themes the booking flow identically to the
// pre-call form and queue panel.

import type { ResolvedWidgetConfig } from '../types';
import { RESET_CSS } from './styles';
import { buttonRadiusFor, controlRadiusFor, fontFamilyFor } from './WidgetPanel';

/**
 * Hex color → rgba with alpha. Local copy (matches `PreCallForm`'s decoupled
 * helper) so components don't import each other for a 3-line utility.
 */
export function hexToRgba(hex: string, alpha: number): string {
	const match = /^#([0-9a-f]{6})$/i.exec(hex);
	if (!match) return hex;
	const r = parseInt(match[1].substring(0, 2), 16);
	const g = parseInt(match[1].substring(2, 4), 16);
	const b = parseInt(match[1].substring(4, 6), 16);
	return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/**
 * Apply the shared widget theme CSS vars to a component host element. Mirrors
 * the per-component theming `PreCallForm.mount()` does so the appointment
 * components inherit the same primary color, radius, font, and dark mode.
 */
export function applyAppointmentTheme(host: HTMLElement, config: ResolvedWidgetConfig): void {
	host.style.setProperty('--ux-primary', config.primaryColor);
	host.style.setProperty('--ux-primary-alpha', hexToRgba(config.primaryColor, 0.2));
	host.style.setProperty('--ux-font-family', fontFamilyFor(config.fontFamily));
	host.style.setProperty('--ux-control-radius', controlRadiusFor(config.borderRadius));
	host.style.setProperty('--ux-button-radius', buttonRadiusFor(config.buttonShape));
	if (config.darkMode) {
		host.style.setProperty('--ux-form-label', '#cbd5e1');
		host.style.setProperty('--ux-form-border', '#334155');
		host.style.setProperty('--ux-form-bg', '#1e293b');
		host.style.setProperty('--ux-form-fg', '#f1f5f9');
		host.style.setProperty('--ux-surface', '#0f172a');
		host.style.setProperty('--ux-fg', '#e2e8f0');
		host.style.setProperty('--ux-body-fg', '#cbd5e1');
		host.style.setProperty('--ux-muted-fg', '#94a3b8');
		host.style.setProperty('--ux-divider', '#1e293b');
	}
}

/**
 * Base CSS fragment shared by the appointment components: reset, layout
 * scaffolding, the form field styles (cloned from `PreCallForm`'s idioms),
 * buttons, and shared status/spinner/error blocks. Each component appends its
 * own component-specific rules.
 */
export const APPOINTMENT_BASE_CSS = `
  ${RESET_CSS}

  :host {
    display: block;
    width: 100%;
  }

  .ux-appt {
    display: flex;
    flex-direction: column;
    gap: 16px;
    padding: 4px 0;
    font-family: var(--ux-font-family, inherit);
    color: var(--ux-fg, #1f2937);
    text-align: left;
    animation: ux-appt-fade 0.2s ease-out;
  }

  @keyframes ux-appt-fade {
    from { opacity: 0; transform: translateY(6px); }
    to { opacity: 1; transform: translateY(0); }
  }

  .ux-appt-heading {
    font-size: 16px;
    font-weight: 600;
    color: var(--ux-fg, #111827);
  }

  .ux-appt-zone {
    font-size: 12px;
    color: var(--ux-muted-fg, #6B7280);
  }

  /* Form fields — cloned from PreCallForm's field idiom for consistency. */
  .ux-field {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .ux-field label {
    font-size: 13px;
    font-weight: 500;
    color: var(--ux-form-label, #374151);
  }

  .ux-field label .required {
    color: #EF4444;
    margin-left: 2px;
  }

  .ux-field input,
  .ux-field textarea {
    font-family: inherit;
    font-size: 14px;
    padding: 8px 12px;
    border: 1px solid var(--ux-form-border, #D1D5DB);
    border-radius: var(--ux-control-radius, 8px);
    background: var(--ux-form-bg, #fff);
    color: var(--ux-form-fg, #111827);
    outline: none;
    transition: border-color 0.15s ease, box-shadow 0.15s ease;
    width: 100%;
  }

  .ux-field input:focus,
  .ux-field textarea:focus {
    border-color: var(--ux-primary);
    box-shadow: 0 0 0 3px var(--ux-primary-alpha);
  }

  .ux-field input.invalid,
  .ux-field textarea.invalid {
    border-color: #EF4444;
  }

  .ux-field textarea {
    resize: vertical;
    min-height: 72px;
  }

  .ux-field-error {
    font-size: 12px;
    color: #EF4444;
    min-height: 16px;
  }

  /* Buttons */
  .ux-btn-primary {
    padding: 10px 16px;
    border-radius: var(--ux-button-radius, 8px);
    color: #fff;
    font-size: 14px;
    font-weight: 600;
    border: none;
    cursor: pointer;
    transition: opacity 0.15s ease;
    width: 100%;
  }
  .ux-btn-primary:hover:not(:disabled) { opacity: 0.9; }
  .ux-btn-primary:disabled { opacity: 0.6; cursor: not-allowed; }

  .ux-btn-secondary {
    padding: 8px 16px;
    border: 1px solid var(--ux-form-border, #D1D5DB);
    border-radius: var(--ux-button-radius, 8px);
    font-size: 13px;
    color: var(--ux-body-fg, #6B7280);
    background: var(--ux-surface, #fff);
    cursor: pointer;
    transition: background 0.15s ease;
  }
  .ux-btn-secondary:hover { background: var(--ux-form-bg, #F9FAFB); }

  .ux-btn-primary:focus-visible,
  .ux-btn-secondary:focus-visible {
    outline: 2px solid var(--ux-primary);
    outline-offset: 2px;
  }

  .ux-spinner {
    display: inline-block;
    width: 14px;
    height: 14px;
    border: 2px solid rgba(255,255,255,0.3);
    border-top-color: #fff;
    border-radius: 50%;
    animation: ux-appt-spin 0.6s linear infinite;
    vertical-align: middle;
    margin-right: 6px;
  }

  @keyframes ux-appt-spin {
    to { transform: rotate(360deg); }
  }

  .ux-form-error {
    font-size: 13px;
    color: #EF4444;
    padding: 8px;
    background: #FEF2F2;
    border-radius: var(--ux-control-radius, 8px);
  }

  /* Loading / empty / error status blocks */
  .ux-status {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    padding: 32px 16px;
    text-align: center;
    color: var(--ux-body-fg, #6B7280);
    font-size: 14px;
  }

  .ux-status-spinner {
    width: 28px;
    height: 28px;
    border: 3px solid var(--ux-form-border, #E5E7EB);
    border-top-color: var(--ux-primary);
    border-radius: 50%;
    animation: ux-appt-spin 0.8s linear infinite;
  }

  @media (prefers-reduced-motion: reduce) {
    .ux-appt,
    .ux-spinner,
    .ux-status-spinner { animation: none; }
  }
`;
