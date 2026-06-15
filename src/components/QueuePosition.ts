import type { ResolvedWidgetConfig, QueueTicket, QueueSessionReady } from '../types';
import { QueueSSE } from '../services/QueueSSE';
import {
	fireAbandonBeacon,
	installQueueHeartbeat,
	installQueueLifecycle,
	type QueueLifecycleStatus
} from '../services/QueueLifecycle';
import { cancelTicket } from '../validation';
import { RESET_CSS, ANIMATIONS_CSS } from './styles';

/** Callback when the queue matched the visitor with an agent (`session_ready`). */
type SessionReadyCallback = (session: QueueSessionReady) => void;
/** Callback when the user explicitly cancels the queue (the "Leave queue" button). */
type CancelCallback = () => void;
/** Callback supplying the widget session bearer token to QueueSSE. */
type GetTokenCallback = () => Promise<string | null>;

const QUEUE_CSS = `
  ${RESET_CSS}
  ${ANIMATIONS_CSS}

  :host {
    display: block;
    width: 100%;
  }

  .queue-container {
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 24px 0;
    gap: 20px;
    animation: univerx-slide-up 0.25s ease-out;
  }

  .queue-heading {
    font-size: 16px;
    font-weight: 600;
    color: #111827;
  }

  .queue-position {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
  }

  .position-number {
    width: 64px;
    height: 64px;
    border-radius: 50%;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 24px;
    font-weight: 700;
    color: #fff;
  }

  .position-text {
    font-size: 14px;
    color: #6B7280;
  }

  .wait-time {
    font-size: 13px;
    color: #9CA3AF;
  }

  .waiting-indicator {
    display: flex;
    gap: 6px;
    align-items: center;
  }

  .waiting-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    opacity: 0.4;
    animation: ux-dot-pulse 1.4s ease-in-out infinite;
  }

  .waiting-dot:nth-child(2) { animation-delay: 0.2s; }
  .waiting-dot:nth-child(3) { animation-delay: 0.4s; }

  @keyframes ux-dot-pulse {
    0%, 100% { opacity: 0.4; transform: scale(1); }
    50% { opacity: 1; transform: scale(1.2); }
  }

  .leave-btn {
    padding: 8px 16px;
    border: 1px solid #D1D5DB;
    border-radius: 8px;
    font-size: 13px;
    color: #6B7280;
    background: #fff;
    cursor: pointer;
    transition: background 0.15s ease, color 0.15s ease;
  }

  .leave-btn:hover {
    background: #FEF2F2;
    color: #EF4444;
    border-color: #FECACA;
  }

  .confirm-overlay {
    position: absolute;
    inset: 0;
    background: rgba(255,255,255,0.95);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 12px;
    z-index: 10;
    border-radius: inherit;
  }

  .confirm-text {
    font-size: 14px;
    color: #374151;
    font-weight: 500;
  }

  .confirm-actions {
    display: flex;
    gap: 8px;
  }

  .confirm-actions button {
    padding: 8px 20px;
    border-radius: 8px;
    font-size: 13px;
    font-weight: 500;
    cursor: pointer;
  }

  .confirm-yes {
    background: #EF4444;
    color: #fff;
    border: none;
  }
  .confirm-yes:hover { opacity: 0.9; }

  .confirm-no {
    background: #fff;
    color: #374151;
    border: 1px solid #D1D5DB;
  }
  .confirm-no:hover { background: #F9FAFB; }

  .connection-error {
    font-size: 12px;
    color: #F59E0B;
    text-align: center;
  }

  .terminal-message {
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 32px 16px;
    gap: 12px;
    text-align: center;
    animation: univerx-slide-up 0.25s ease-out;
  }

  .terminal-title {
    font-size: 16px;
    font-weight: 600;
    color: #111827;
  }

  .terminal-text {
    font-size: 13px;
    color: #6B7280;
    line-height: 1.5;
  }
`;

export class QueuePosition {
	private host: HTMLElement | null = null;
	private shadow: ShadowRoot | null = null;
	private config: ResolvedWidgetConfig;
	private ticket: QueueTicket;
	private getToken: GetTokenCallback;
	private sse: QueueSSE | null = null;
	private onSessionReady: SessionReadyCallback;
	private onCancel: CancelCallback;
	private position: number;
	private estimatedWait: number | null;
	private confirming = false;
	private terminal = false;
	private localStatus: QueueLifecycleStatus = 'waiting';
	private lifecycleDispose: (() => void) | null = null;
	private heartbeatDispose: (() => void) | null = null;

	constructor(
		config: ResolvedWidgetConfig,
		ticket: QueueTicket,
		getToken: GetTokenCallback,
		onSessionReady: SessionReadyCallback,
		onCancel: CancelCallback
	) {
		this.config = config;
		this.ticket = ticket;
		this.getToken = getToken;
		this.position = ticket.position;
		this.estimatedWait = ticket.estimatedWaitSeconds;
		this.onSessionReady = onSessionReady;
		this.onCancel = onCancel;
	}

	mount(container: HTMLElement): void {
		this.host = document.createElement('div');
		this.host.style.position = 'relative';
		this.shadow = this.host.attachShadow({ mode: 'closed' });

		const style = document.createElement('style');
		style.textContent = QUEUE_CSS;
		this.shadow.appendChild(style);

		container.appendChild(this.host);

		this.render();
		this.startSSE();
		void this.installLifecycle();
	}

	unmount(): void {
		this.sse?.disconnect();
		this.sse = null;
		this.heartbeatDispose?.();
		this.heartbeatDispose = null;
		this.lifecycleDispose?.();
		this.lifecycleDispose = null;
		// Belt-and-suspenders: if the panel closes while still waiting (no
		// pagehide / beforeunload to trigger the lifecycle), fire a final
		// abandon beacon. sendBeacon returns immediately so it's safe in the
		// teardown path.
		if (this.statusForLifecycle() === 'waiting') {
			fireAbandonBeacon(this.config.apiUrl, this.ticket.ticketId);
		}
		this.host?.remove();
		this.host = null;
		this.shadow = null;
	}

	private async installLifecycle(): Promise<void> {
		const token = await this.getToken();
		// Component may have been unmounted while we awaited the token.
		if (!this.host) return;
		this.lifecycleDispose = installQueueLifecycle({
			apiUrl: this.config.apiUrl,
			ticketId: this.ticket.ticketId,
			sessionToken: token ?? '',
			getStatus: () => this.statusForLifecycle(),
			onAbandon: () => {
				this.localStatus = 'terminal';
			}
		});
		this.heartbeatDispose = installQueueHeartbeat({
			apiUrl: this.config.apiUrl,
			ticketId: this.ticket.ticketId,
			sessionToken: token ?? '',
			isActive: () => {
				const s = this.statusForLifecycle();
				return s === 'waiting' || s === 'assigned';
			},
			onTick: (ok) => {
				if (!ok) {
					// Don't surface anything — server timeout is authoritative.
					console.debug('[widget] heartbeat failed; relying on server timeout');
				}
			}
		});
	}

	private statusForLifecycle(): QueueLifecycleStatus {
		if (this.terminal) return 'terminal';
		return this.localStatus;
	}

	private render(): void {
		if (!this.shadow) return;

		const existing = this.shadow.querySelector('.queue-container');
		existing?.remove();
		const existingConfirm = this.shadow.querySelector('.confirm-overlay');
		existingConfirm?.remove();

		const container = document.createElement('div');
		container.className = 'queue-container';

		const heading = document.createElement('div');
		heading.className = 'queue-heading';
		heading.textContent = "You're in the queue";
		container.appendChild(heading);

		const posSection = document.createElement('div');
		posSection.className = 'queue-position';

		const posCircle = document.createElement('div');
		posCircle.className = 'position-number';
		posCircle.style.background = this.config.primaryColor;
		posCircle.textContent = String(this.position);
		posSection.appendChild(posCircle);

		const posText = document.createElement('div');
		posText.className = 'position-text';
		posText.textContent = `Position ${this.position} in queue`;
		posSection.appendChild(posText);

		container.appendChild(posSection);

		if (this.estimatedWait !== null && this.estimatedWait !== undefined) {
			const waitEl = document.createElement('div');
			waitEl.className = 'wait-time';
			waitEl.textContent = `Estimated wait: ${this.formatWait(this.estimatedWait)}`;
			container.appendChild(waitEl);
		}

		const indicator = document.createElement('div');
		indicator.className = 'waiting-indicator';
		for (let i = 0; i < 3; i++) {
			const dot = document.createElement('div');
			dot.className = 'waiting-dot';
			dot.style.background = this.config.primaryColor;
			indicator.appendChild(dot);
		}
		container.appendChild(indicator);

		const leaveBtn = document.createElement('button');
		leaveBtn.className = 'leave-btn';
		leaveBtn.textContent = 'Leave queue';
		leaveBtn.addEventListener('click', () => this.showConfirmation());
		container.appendChild(leaveBtn);

		this.shadow.appendChild(container);
	}

	private renderTerminal(title: string, message: string): void {
		if (!this.shadow) return;
		this.terminal = true;
		this.sse?.disconnect();
		this.sse = null;

		const styleEl = this.shadow.querySelector('style');
		while (this.shadow.lastChild && this.shadow.lastChild !== styleEl) {
			this.shadow.removeChild(this.shadow.lastChild);
		}

		const container = document.createElement('div');
		container.className = 'terminal-message';

		const titleEl = document.createElement('div');
		titleEl.className = 'terminal-title';
		titleEl.textContent = title;
		container.appendChild(titleEl);

		const textEl = document.createElement('div');
		textEl.className = 'terminal-text';
		textEl.textContent = message;
		container.appendChild(textEl);

		this.shadow.appendChild(container);
	}

	private showConfirmation(): void {
		if (!this.shadow || this.confirming || this.terminal) return;
		this.confirming = true;

		const overlay = document.createElement('div');
		overlay.className = 'confirm-overlay';

		const text = document.createElement('div');
		text.className = 'confirm-text';
		text.textContent = 'Leave the queue?';
		overlay.appendChild(text);

		const actions = document.createElement('div');
		actions.className = 'confirm-actions';

		const yesBtn = document.createElement('button');
		yesBtn.className = 'confirm-yes';
		yesBtn.textContent = 'Yes, leave';
		yesBtn.addEventListener('click', () => void this.leaveQueue());

		const noBtn = document.createElement('button');
		noBtn.className = 'confirm-no';
		noBtn.textContent = 'Stay';
		noBtn.addEventListener('click', () => {
			overlay.remove();
			this.confirming = false;
		});

		actions.appendChild(yesBtn);
		actions.appendChild(noBtn);
		overlay.appendChild(actions);

		this.shadow.appendChild(overlay);
	}

	private async leaveQueue(): Promise<void> {
		const token = await this.getToken();
		if (token) {
			await cancelTicket(this.config.apiUrl, token, this.ticket.ticketId);
		}
		this.sse?.disconnect();
		this.sse = null;
		this.onCancel();
	}

	private startSSE(): void {
		this.sse = new QueueSSE({
			apiUrl: this.config.apiUrl,
			ticketId: this.ticket.ticketId,
			getToken: this.getToken,
			onEvent: (type, data) => this.handleSseEvent(type, data),
			onError: () => {
				this.showConnectionError();
			}
		});
		this.sse.connect();
	}

	private handleSseEvent(type: string, data: unknown): void {
		if (this.terminal) return;
		const payload = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;

		switch (type) {
			case 'queue_position': {
				const position = payload.position;
				const eta = payload.estimated_wait_seconds;
				if (typeof position === 'number') this.position = position;
				this.estimatedWait = typeof eta === 'number' ? eta : null;
				this.updatePositionDisplay();
				this.updateWaitDisplay();
				this.host?.dispatchEvent(
					new CustomEvent('univerx-queue-position', {
						detail: {
							position: this.position,
							estimatedWaitSeconds: this.estimatedWait
						}
					})
				);
				break;
			}
			case 'session_ready': {
				const sessionId = payload.session_id;
				const sessionUrl = payload.session_url;
				const sessionToken = payload.session_token;
				if (typeof sessionId !== 'string') return;
				// Mark assigned before tearing down so the lifecycle gate sees
				// the new status if unmount fires synchronously inside the
				// session-ready callback.
				this.localStatus = 'assigned';
				this.sse?.disconnect();
				this.sse = null;
				this.onSessionReady({
					sessionId,
					sessionUrl: typeof sessionUrl === 'string' ? sessionUrl : undefined,
					sessionToken: typeof sessionToken === 'string' ? sessionToken : undefined
				});
				break;
			}
			case 'ticket_assigned':
				// Assignment is not enough to join the call. Wait for session_ready,
				// which carries the session ID and optional visitor join token.
				// Bumping localStatus blocks the lifecycle abandon path — the
				// agent is preparing and the call is no longer "just waiting".
				this.localStatus = 'assigned';
				break;
			case 'ticket_cancelled':
				this.renderTerminal('Ticket cancelled', 'This queue ticket was cancelled.');
				break;
			case 'ticket_expired':
				this.renderTerminal(
					'Ticket expired',
					'Your spot in the queue expired. Please rejoin if you still need help.'
				);
				break;
			case 'ticket_completed':
				this.renderTerminal('Call ended', 'The call has ended. Thanks for connecting with us.');
				break;
			default:
				break;
		}
	}

	private updatePositionDisplay(): void {
		if (!this.shadow) return;
		const circle = this.shadow.querySelector('.position-number');
		const text = this.shadow.querySelector('.position-text');
		if (circle) circle.textContent = String(this.position);
		if (text) text.textContent = `Position ${this.position} in queue`;
	}

	private updateWaitDisplay(): void {
		if (!this.shadow) return;
		let waitEl = this.shadow.querySelector('.wait-time');
		if (this.estimatedWait !== null && this.estimatedWait !== undefined) {
			if (!waitEl) {
				waitEl = document.createElement('div');
				waitEl.className = 'wait-time';
				const indicator = this.shadow.querySelector('.waiting-indicator');
				indicator?.before(waitEl);
			}
			waitEl.textContent = `Estimated wait: ${this.formatWait(this.estimatedWait)}`;
		} else if (waitEl) {
			waitEl.remove();
		}
	}

	private showConnectionError(): void {
		if (!this.shadow) return;
		if (this.shadow.querySelector('.connection-error')) return;

		const errEl = document.createElement('div');
		errEl.className = 'connection-error';
		errEl.textContent = 'Connection lost. Updates may be delayed.';

		const container = this.shadow.querySelector('.queue-container');
		container?.appendChild(errEl);
	}

	private formatWait(seconds: number): string {
		if (seconds < 60) return `${seconds}s`;
		const mins = Math.ceil(seconds / 60);
		return mins === 1 ? '~1 minute' : `~${mins} minutes`;
	}
}
