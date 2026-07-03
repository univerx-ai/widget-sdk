import type { ResolvedWidgetConfig, WidgetBorderRadius, WidgetButtonShape } from '../types';
import { RESET_CSS, ANIMATIONS_CSS } from './styles';
import { CLOSE_ICON } from './icons';

interface PanelMeta {
	widgetName?: string;
	logoUrl?: string;
}

const SYSTEM_FONT_STACK =
	"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";

/**
 * Border radius for the panel, bubble, and other large surfaces. Mirrors the
 * mapping in `src/lib/components/admin/WidgetPreview.svelte:27-37` so the live
 * widget matches the admin preview.
 */
export function panelRadiusFor(choice: WidgetBorderRadius | undefined): string {
	switch (choice) {
		case 'none':
			return '0';
		case 'sm':
			return '6px';
		case 'lg':
			return '18px';
		case 'full':
			return '24px';
		default:
			return '12px';
	}
}

/** Tighter radius scale for inputs, textareas, and selects inside the panel. */
export function controlRadiusFor(choice: WidgetBorderRadius | undefined): string {
	switch (choice) {
		case 'none':
			return '0';
		case 'sm':
			return '4px';
		case 'lg':
			return '12px';
		case 'full':
			return '9999px';
		default:
			return '8px';
	}
}

/** Submit button radius, driven by the admin "button shape" preset. */
export function buttonRadiusFor(shape: WidgetButtonShape | undefined): string {
	switch (shape) {
		case 'square':
			return '4px';
		case 'pill':
			return '9999px';
		default:
			return '8px';
	}
}

/** Translate the admin font-family preset into a CSS `font-family` value. */
export function fontFamilyFor(choice: string | undefined): string {
	switch (choice) {
		case 'inter':
			return `'Inter', ${SYSTEM_FONT_STACK}`;
		case 'roboto':
			return `'Roboto', ${SYSTEM_FONT_STACK}`;
		case 'open-sans':
			return `'Open Sans', ${SYSTEM_FONT_STACK}`;
		default:
			return SYSTEM_FONT_STACK;
	}
}

const PANEL_CSS = `
  ${RESET_CSS}
  ${ANIMATIONS_CSS}

  :host {
    position: fixed;
    z-index: 2147483645;
    font-family: var(--ux-font-family, ${SYSTEM_FONT_STACK});
  }
  :host(.bottom-right) {
    bottom: 88px;
    right: 20px;
  }
  :host(.bottom-left) {
    bottom: 88px;
    left: 20px;
  }

  .panel {
    width: 370px;
    height: 550px;
    max-height: calc(100vh - 120px);
    background: var(--ux-surface, #fff);
    color: var(--ux-fg, #1f2937);
    border-radius: var(--ux-panel-radius, 12px);
    box-shadow: 0 8px 30px rgba(0, 0, 0, 0.12);
    display: flex;
    flex-direction: column;
    overflow: hidden;
    animation: univerx-slide-up 0.25s ease-out;
  }
  .panel.closing {
    animation: univerx-slide-down 0.2s ease-in forwards;
  }

  @media (max-width: 400px) {
    .panel {
      width: calc(100vw - 24px);
      height: calc(100vh - 120px);
    }
    :host(.bottom-right),
    :host(.bottom-left) {
      right: 12px;
      left: 12px;
    }
  }

  .header {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 16px;
    color: #fff;
    border-radius: var(--ux-panel-radius, 12px) var(--ux-panel-radius, 12px) 0 0;
  }
  .header-logo {
    width: 32px;
    height: 32px;
    border-radius: 8px;
    object-fit: cover;
    background: rgba(255, 255, 255, 0.2);
    flex-shrink: 0;
  }
  .header-title {
    flex: 1;
    font-size: 16px;
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .header-close {
    color: rgba(255, 255, 255, 0.8);
    padding: 4px;
    border-radius: 6px;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: background 0.15s ease;
  }
  .header-close:hover {
    background: rgba(255, 255, 255, 0.15);
    color: #fff;
  }

  .body {
    flex: 1;
    padding: 20px 16px;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    color: var(--ux-body-fg, #6B7280);
    font-size: 14px;
    line-height: 1.5;
    text-align: center;
  }

  .footer {
    padding: 10px 16px;
    border-top: 1px solid var(--ux-divider, #F3F4F6);
    text-align: center;
  }
  .footer a {
    color: var(--ux-muted-fg, #9CA3AF);
    font-size: 11px;
    text-decoration: none;
    transition: color 0.15s ease;
  }
  .footer a:hover {
    color: var(--ux-body-fg, #6B7280);
  }
`;

export class WidgetPanel {
	private host: HTMLElement | null = null;
	private shadow: ShadowRoot | null = null;
	private panelEl: HTMLDivElement | null = null;
	private bodyEl: HTMLDivElement | null = null;
	private config: ResolvedWidgetConfig;
	private meta: PanelMeta;
	private visible = false;
	private onClose: (() => void) | null = null;

	constructor(config: ResolvedWidgetConfig, meta: PanelMeta) {
		this.config = config;
		this.meta = meta;
	}

	mount(container: HTMLElement): void {
		this.host = document.createElement('div');
		this.shadow = this.host.attachShadow({ mode: 'closed' });

		this.host.style.position = 'fixed';
		this.host.style.zIndex = '2147483645';

		this.host.style.setProperty('--ux-font-family', fontFamilyFor(this.config.fontFamily));
		this.host.style.setProperty('--ux-panel-radius', panelRadiusFor(this.config.borderRadius));
		if (this.config.darkMode) {
			this.host.style.setProperty('--ux-surface', '#0f172a');
			this.host.style.setProperty('--ux-fg', '#e2e8f0');
			this.host.style.setProperty('--ux-body-fg', '#cbd5e1');
			this.host.style.setProperty('--ux-muted-fg', '#94a3b8');
			this.host.style.setProperty('--ux-divider', '#1e293b');
		}

		const style = document.createElement('style');
		style.textContent = PANEL_CSS;
		this.shadow.appendChild(style);

		this.panelEl = document.createElement('div');
		this.panelEl.className = 'panel';

		// Header
		const header = document.createElement('div');
		header.className = 'header';
		header.style.background = this.config.primaryColor;

		if (this.meta.logoUrl) {
			const logo = document.createElement('img');
			logo.className = 'header-logo';
			logo.src = this.meta.logoUrl;
			logo.alt = '';
			header.appendChild(logo);
		}

		const title = document.createElement('span');
		title.className = 'header-title';
		title.textContent = this.meta.widgetName ?? 'Chat';
		header.appendChild(title);

		const closeBtn = document.createElement('button');
		closeBtn.className = 'header-close';
		closeBtn.setAttribute('aria-label', 'Close widget');
		closeBtn.innerHTML = CLOSE_ICON;
		this.onClose = () => {
			// Find the WidgetClient's close method via the toggle callback indirection
			// Panel emits a custom event that WidgetClient listens for
			this.host?.dispatchEvent(new CustomEvent('univerx-close'));
		};
		closeBtn.addEventListener('click', this.onClose);
		header.appendChild(closeBtn);

		this.panelEl.appendChild(header);

		// Body
		this.bodyEl = document.createElement('div');
		this.bodyEl.className = 'body';
		this.bodyEl.textContent = this.config.greeting;
		this.panelEl.appendChild(this.bodyEl);

		// Footer
		const footer = document.createElement('div');
		footer.className = 'footer';
		const link = document.createElement('a');
		link.href = 'https://univerx.ai';
		link.target = '_blank';
		link.rel = 'noopener noreferrer';
		link.textContent = 'Powered by Univerx';
		footer.appendChild(link);
		this.panelEl.appendChild(footer);

		this.shadow.appendChild(this.panelEl);

		// Position
		if (this.config.position === 'bottom-right') {
			this.host.style.bottom = '88px';
			this.host.style.right = '20px';
		} else {
			this.host.style.bottom = '88px';
			this.host.style.left = '20px';
		}

		// Hidden by default
		this.host.style.display = 'none';

		container.appendChild(this.host);
	}

	unmount(): void {
		this.host?.remove();
		this.host = null;
		this.shadow = null;
		this.panelEl = null;
		this.onClose = null;
	}

	/** Get the body container element for content injection */
	getBodyContainer(): HTMLDivElement | null {
		return this.bodyEl;
	}

	show(): void {
		if (!this.host || !this.panelEl) return;
		this.visible = true;
		this.panelEl.classList.remove('closing');
		this.host.style.display = 'block';
	}

	hide(): void {
		if (!this.host || !this.panelEl) return;
		this.visible = false;

		this.panelEl.classList.add('closing');
		// Remove after animation completes
		const onEnd = () => {
			if (!this.visible && this.host) {
				this.host.style.display = 'none';
			}
			this.panelEl?.removeEventListener('animationend', onEnd);
		};
		this.panelEl.addEventListener('animationend', onEnd);
	}
}
