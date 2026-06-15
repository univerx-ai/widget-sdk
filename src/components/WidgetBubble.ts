import type { ResolvedWidgetConfig, WidgetButtonShape } from '../types';
import { RESET_CSS, ANIMATIONS_CSS } from './styles';
import { CHAT_ICON, CLOSE_ICON } from './icons';

/**
 * Hex color to rgba with alpha.
 * Falls back to the original value if not a simple hex.
 */
function hexToRgba(hex: string, alpha: number): string {
	const match = /^#([0-9a-f]{6})$/i.exec(hex);
	if (!match) return hex;
	const r = parseInt(match[1].substring(0, 2), 16);
	const g = parseInt(match[1].substring(2, 4), 16);
	const b = parseInt(match[1].substring(4, 6), 16);
	return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function bubbleRadiusFor(s: WidgetButtonShape): string {
	switch (s) {
		case 'square':
			return '8px';
		case 'rounded':
			return '16px';
		case 'pill':
		default:
			return '50%';
	}
}

const BUBBLE_CSS = `
  ${RESET_CSS}
  ${ANIMATIONS_CSS}

  :host {
    position: fixed;
    z-index: 2147483646;
  }
  :host(.bottom-right) {
    bottom: 20px;
    right: 20px;
  }
  :host(.bottom-left) {
    bottom: 20px;
    left: 20px;
  }

  .bubble {
    width: 56px;
    height: 56px;
    border-radius: var(--ux-bubble-radius, 50%);
    display: flex;
    align-items: center;
    justify-content: center;
    color: #fff;
    background: var(--ux-color);
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
    transition: transform 0.2s ease, box-shadow 0.2s ease;
    animation: univerx-pulse 2s ease-in-out 1;
    --ux-color-alpha: ${hexToRgba('#4F46E5', 0.4)};
  }
  .bubble:hover {
    transform: scale(1.08);
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.2);
  }
  .bubble:active {
    transform: scale(0.95);
  }

  .bubble .icon-open,
  .bubble .icon-close {
    position: absolute;
    transition: opacity 0.2s ease, transform 0.2s ease;
  }
  .bubble .icon-close {
    opacity: 0;
    transform: rotate(-90deg);
  }
  .bubble.active .icon-open {
    opacity: 0;
    transform: rotate(90deg);
  }
  .bubble.active .icon-close {
    opacity: 1;
    transform: rotate(0deg);
  }

  .badge {
    position: absolute;
    top: -4px;
    right: -4px;
    min-width: 20px;
    height: 20px;
    padding: 0 6px;
    border-radius: 10px;
    background: #EF4444;
    color: #fff;
    font-size: 11px;
    font-weight: 600;
    line-height: 20px;
    text-align: center;
    display: none;
  }
  .badge.visible {
    display: block;
  }
`;

export class WidgetBubble {
	private host: HTMLElement | null = null;
	private shadow: ShadowRoot | null = null;
	private buttonEl: HTMLButtonElement | null = null;
	private badgeEl: HTMLSpanElement | null = null;
	private config: ResolvedWidgetConfig;
	private onToggle: () => void;

	constructor(config: ResolvedWidgetConfig, onToggle: () => void) {
		this.config = config;
		this.onToggle = onToggle;
	}

	mount(container: HTMLElement): void {
		this.host = document.createElement('div');
		this.shadow = this.host.attachShadow({ mode: 'closed' });

		// Apply position class on the host
		this.host.className = this.config.position;
		// Style the host as fixed positioned via the :host rule
		this.host.style.position = 'fixed';
		this.host.style.zIndex = '2147483646';

		const style = document.createElement('style');
		style.textContent = BUBBLE_CSS;
		this.shadow.appendChild(style);

		this.buttonEl = document.createElement('button');
		this.buttonEl.className = 'bubble';
		this.buttonEl.setAttribute('aria-label', 'Toggle chat widget');
		this.buttonEl.style.setProperty('--ux-color', this.config.primaryColor);
		this.buttonEl.style.setProperty('--ux-color-alpha', hexToRgba(this.config.primaryColor, 0.4));
		this.buttonEl.style.setProperty('--ux-bubble-radius', bubbleRadiusFor(this.config.buttonShape));
		this.buttonEl.style.background = this.config.primaryColor;
		this.buttonEl.addEventListener('click', this.onToggle);

		const openIcon = document.createElement('span');
		openIcon.className = 'icon-open';
		openIcon.innerHTML = CHAT_ICON;
		this.buttonEl.appendChild(openIcon);

		const closeIcon = document.createElement('span');
		closeIcon.className = 'icon-close';
		closeIcon.innerHTML = CLOSE_ICON;
		this.buttonEl.appendChild(closeIcon);

		this.badgeEl = document.createElement('span');
		this.badgeEl.className = 'badge';
		this.badgeEl.textContent = '0';
		this.buttonEl.appendChild(this.badgeEl);

		this.shadow.appendChild(this.buttonEl);

		// Apply position directly on host element
		if (this.config.position === 'bottom-right') {
			this.host.style.bottom = '20px';
			this.host.style.right = '20px';
		} else {
			this.host.style.bottom = '20px';
			this.host.style.left = '20px';
		}

		container.appendChild(this.host);
	}

	unmount(): void {
		if (this.buttonEl) {
			this.buttonEl.removeEventListener('click', this.onToggle);
		}
		this.host?.remove();
		this.host = null;
		this.shadow = null;
		this.buttonEl = null;
		this.badgeEl = null;
	}

	setActive(active: boolean): void {
		if (active) {
			this.buttonEl?.classList.add('active');
		} else {
			this.buttonEl?.classList.remove('active');
		}
	}

	setBadge(count: number): void {
		if (!this.badgeEl) return;
		if (count > 0) {
			this.badgeEl.textContent = count > 99 ? '99+' : String(count);
			this.badgeEl.classList.add('visible');
		} else {
			this.badgeEl.classList.remove('visible');
		}
	}
}
