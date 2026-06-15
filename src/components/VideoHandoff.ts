import type { ResolvedWidgetConfigFull, QueueSessionReady } from '../types';
import { CallOverlay } from './CallOverlay';
import { RESET_CSS, ANIMATIONS_CSS } from './styles';
import { VIDEO_ICON } from './icons';

/** Callback when video call starts */
type CallStartCallback = () => void;
/** Callback when video call ends */
type CallEndCallback = () => void;

const CHIP_CSS = `
  ${RESET_CSS}
  ${ANIMATIONS_CSS}

  :host { display: block; width: 100%; height: 100%; }

  .chip {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
    padding: 32px 20px;
    text-align: center;
    animation: univerx-slide-up 0.25s ease-out;
  }

  .chip-icon {
    width: 48px;
    height: 48px;
    border-radius: 50%;
    background: #10B981;
    display: flex;
    align-items: center;
    justify-content: center;
    color: #fff;
    animation: ux-pulse-green 2s ease-in-out infinite;
  }

  @keyframes ux-pulse-green {
    0%, 100% { box-shadow: 0 0 0 0 rgba(16, 185, 129, 0.4); }
    50% { box-shadow: 0 0 0 12px transparent; }
  }

  .chip-text {
    font-size: 15px;
    font-weight: 500;
    color: #111827;
  }

  .chip-hint {
    font-size: 13px;
    color: #6B7280;
    line-height: 1.4;
  }
`;

/**
 * Thin wrapper that pops the customer into a draggable, fullscreen-capable
 * floating overlay anchored to `document.body`. The overlay owns the LiveKit
 * Room connection directly — there is no popout window and no iframed call
 * page.
 *
 * `mount(container)` is preserved so existing call sites in `WidgetClient`
 * keep working: it renders a small "Call in progress" chip inside the bubble
 * panel body, while the real call UI lives in the floating overlay.
 */
export class VideoHandoff {
	private overlay: CallOverlay;
	private host: HTMLElement | null = null;
	private mounted = false;

	constructor(
		config: ResolvedWidgetConfigFull,
		session: QueueSessionReady,
		onCallStart: CallStartCallback,
		onCallEnd: CallEndCallback
	) {
		this.overlay = new CallOverlay(config, session, {
			onCallStart,
			onCallEnd
		});
	}

	mount(container?: HTMLElement): void {
		if (this.mounted) return;
		this.mounted = true;

		if (container) {
			const host = document.createElement('div');
			const shadow = host.attachShadow({ mode: 'closed' });
			const style = document.createElement('style');
			style.textContent = CHIP_CSS;
			shadow.appendChild(style);

			const chip = document.createElement('div');
			chip.className = 'chip';

			const icon = document.createElement('div');
			icon.className = 'chip-icon';
			icon.innerHTML = VIDEO_ICON;
			chip.appendChild(icon);

			const text = document.createElement('div');
			text.className = 'chip-text';
			text.textContent = 'Call in progress';
			chip.appendChild(text);

			const hint = document.createElement('div');
			hint.className = 'chip-hint';
			hint.textContent = 'Manage your call in the floating window.';
			chip.appendChild(hint);

			shadow.appendChild(chip);
			container.appendChild(host);
			this.host = host;
		}

		this.overlay.mount();
	}

	unmount(): void {
		if (!this.mounted) return;
		this.mounted = false;
		this.host?.remove();
		this.host = null;
		this.overlay.unmount();
	}
}
