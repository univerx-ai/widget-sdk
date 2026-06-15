import {
	Room,
	RoomEvent,
	Track,
	type RemoteAudioTrack,
	type RemoteTrack,
	type RemoteVideoTrack,
	type LocalTrackPublication,
	type LocalVideoTrack
} from 'livekit-client';
import type { ResolvedWidgetConfigFull, QueueSessionReady } from '../types';
import { RESET_CSS } from './styles';

export type CallOverlayCallbacks = {
	onCallStart: () => void;
	onCallEnd: () => void;
};

const DEFAULT_WIDTH = 420;
const DEFAULT_HEIGHT = 560;
const MIN_MARGIN = 8;

const OVERLAY_CSS = `
  ${RESET_CSS}

  :host {
    position: fixed;
    top: 0;
    left: 0;
    width: ${DEFAULT_WIDTH}px;
    height: ${DEFAULT_HEIGHT}px;
    z-index: 2147483647;
    transform: translate(var(--ux-x, calc(100vw - ${DEFAULT_WIDTH + 24}px)), var(--ux-y, calc(100vh - ${DEFAULT_HEIGHT + 24}px)));
    box-shadow: 0 24px 64px rgba(0, 0, 0, 0.32);
    border-radius: 16px;
    overflow: hidden;
    background: #0b0d12;
    color: #fff;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    user-select: none;
  }

  :host(.fullscreen) {
    top: 0 !important;
    left: 0 !important;
    width: 100vw !important;
    height: 100vh !important;
    border-radius: 0;
    transform: none !important;
  }

  .root {
    display: grid;
    grid-template-rows: auto 1fr auto;
    width: 100%;
    height: 100%;
    background: #0b0d12;
  }

  .header {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 10px 12px;
    background: rgba(255, 255, 255, 0.04);
    cursor: grab;
    touch-action: none;
  }
  .header.dragging { cursor: grabbing; }

  :host(.fullscreen) .header { cursor: default; }

  .title {
    flex: 1;
    font-size: 13px;
    font-weight: 500;
    letter-spacing: 0.02em;
    color: rgba(255, 255, 255, 0.78);
  }

  .header-btn {
    appearance: none;
    background: rgba(255, 255, 255, 0.08);
    border: none;
    color: #fff;
    width: 28px;
    height: 28px;
    border-radius: 8px;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0;
  }
  .header-btn:hover { background: rgba(255, 255, 255, 0.16); }
  .header-btn.end { background: #ef4444; }
  .header-btn.end:hover { background: #dc2626; }
  .header-btn svg { width: 14px; height: 14px; }

  .stage {
    position: relative;
    background: #000;
    overflow: hidden;
  }
  .remote {
    width: 100%;
    height: 100%;
    object-fit: cover;
    background: #000;
  }
  .pip {
    position: absolute;
    right: 12px;
    bottom: 12px;
    width: 110px;
    height: 150px;
    border-radius: 12px;
    overflow: hidden;
    background: #111;
    box-shadow: 0 6px 18px rgba(0, 0, 0, 0.4);
  }
  .pip video { width: 100%; height: 100%; object-fit: cover; transform: scaleX(-1); }

  .status {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    color: rgba(255, 255, 255, 0.7);
    font-size: 14px;
    text-align: center;
    padding: 24px;
  }

  .footer {
    display: flex;
    justify-content: center;
    gap: 10px;
    padding: 12px;
    background: rgba(0, 0, 0, 0.4);
  }
  .ctrl-btn {
    appearance: none;
    background: rgba(255, 255, 255, 0.12);
    border: none;
    color: #fff;
    width: 44px;
    height: 44px;
    border-radius: 22px;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0;
  }
  .ctrl-btn:hover { background: rgba(255, 255, 255, 0.2); }
  .ctrl-btn.off { background: #ef4444; }
  .ctrl-btn.off:hover { background: #dc2626; }
  .ctrl-btn svg { width: 18px; height: 18px; }
`;

const ICON_FULLSCREEN_ENTER = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9V4h5"/><path d="M20 9V4h-5"/><path d="M4 15v5h5"/><path d="M20 15v5h-5"/></svg>`;
const ICON_FULLSCREEN_EXIT = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 4v5H4"/><path d="M15 4v5h5"/><path d="M9 20v-5H4"/><path d="M15 20v-5h5"/></svg>`;
const ICON_HANGUP = `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 9c-1.6 0-3.15.25-4.6.72v3.1c0 .39-.23.74-.56.9-.98.49-1.87 1.12-2.66 1.85-.18.18-.43.28-.7.28a.97.97 0 0 1-.7-.29L.29 13.08a.96.96 0 0 1-.29-.7c0-.28.11-.53.29-.71C3.34 8.78 7.46 7 12 7s8.66 1.78 11.71 4.67c.18.18.29.43.29.71 0 .28-.11.53-.29.71l-2.48 2.48c-.18.18-.43.29-.7.29-.27 0-.52-.1-.7-.28a11.27 11.27 0 0 0-2.67-1.85.996.996 0 0 1-.56-.9v-3.1A16.27 16.27 0 0 0 12 9z"/></svg>`;
const ICON_MIC_ON = `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 14c1.66 0 3-1.34 3-3V5c0-1.66-1.34-3-3-3s-3 1.34-3 3v6c0 1.66 1.34 3 3 3z"/><path d="M17 11c0 2.76-2.24 5-5 5s-5-2.24-5-5H5c0 3.53 2.61 6.43 6 6.92V21h2v-3.08c3.39-.49 6-3.39 6-6.92h-2z"/></svg>`;
const ICON_MIC_OFF = `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M19 11h-1.7c0 .74-.16 1.43-.43 2.05l1.23 1.23A6.93 6.93 0 0 0 19 11z"/><path d="M15 11.16V5c0-1.66-1.34-3-3-3-1.6 0-2.91 1.25-2.99 2.83L15 11.16z"/><path d="M4.27 3 3 4.27l6.01 6.01V11c0 1.66 1.33 3 2.99 3 .22 0 .44-.03.65-.08l1.66 1.66c-.71.33-1.5.52-2.31.52-2.76 0-5.3-2.1-5.3-5.1H5c0 3.41 2.72 6.23 6 6.72V21h2v-3.28c.91-.13 1.77-.45 2.55-.9L19.73 21 21 19.73 4.27 3z"/></svg>`;
const ICON_CAM_ON = `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M17 10.5V7c0-.55-.45-1-1-1H4c-.55 0-1 .45-1 1v10c0 .55.45 1 1 1h12c.55 0 1-.45 1-1v-3.5l4 4v-11l-4 4z"/></svg>`;
const ICON_CAM_OFF = `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M21 6.5l-4 4V7c0-.55-.45-1-1-1H9.82L21 17.18V6.5zM3.27 2 2 3.27 4.73 6H4c-.55 0-1 .45-1 1v10c0 .55.45 1 1 1h12c.21 0 .39-.08.54-.18L19.73 21 21 19.73 3.27 2z"/></svg>`;

type Position = { x: number; y: number };

type DragState =
	| { kind: 'idle' }
	| { kind: 'pointer'; pointerId: number; startX: number; startY: number; basePos: Position };

export class CallOverlay {
	private config: ResolvedWidgetConfigFull;
	private session: QueueSessionReady;
	private callbacks: CallOverlayCallbacks;

	private host: HTMLElement | null = null;
	private shadow: ShadowRoot | null = null;

	private headerEl: HTMLDivElement | null = null;
	private titleEl: HTMLDivElement | null = null;
	private fullscreenBtn: HTMLButtonElement | null = null;
	private endBtn: HTMLButtonElement | null = null;
	private remoteVideoEl: HTMLVideoElement | null = null;
	private remoteAudioEl: HTMLAudioElement | null = null;
	private localVideoEl: HTMLVideoElement | null = null;
	private statusEl: HTMLDivElement | null = null;
	private pipEl: HTMLDivElement | null = null;
	private micBtn: HTMLButtonElement | null = null;
	private camBtn: HTMLButtonElement | null = null;

	private room: Room | null = null;
	private callStartFired = false;
	private intentionalDisconnect = false;
	private remoteVideoTrack: RemoteVideoTrack | null = null;
	private remoteAudioTrack: RemoteAudioTrack | null = null;
	private localVideoTrack: LocalVideoTrack | null = null;

	private position: Position = { x: 0, y: 0 };
	private positionInit = false;
	private fullscreen = false;
	private drag: DragState = { kind: 'idle' };
	private micMuted = false;
	private camOff = false;

	constructor(
		config: ResolvedWidgetConfigFull,
		session: QueueSessionReady,
		callbacks: CallOverlayCallbacks
	) {
		this.config = config;
		this.session = session;
		this.callbacks = callbacks;
	}

	mount(): void {
		if (this.host) return;

		const host = document.createElement('div');
		host.setAttribute('data-univerx-call-overlay', '');
		this.host = host;
		const shadow = host.attachShadow({ mode: 'closed' });
		this.shadow = shadow;
		host.style.setProperty('--ux-primary', this.config.primaryColor);

		const style = document.createElement('style');
		style.textContent = OVERLAY_CSS;
		shadow.appendChild(style);

		const root = document.createElement('div');
		root.className = 'root';

		// Header
		const header = document.createElement('div');
		header.className = 'header';
		this.headerEl = header;

		const title = document.createElement('div');
		title.className = 'title';
		title.textContent = 'Connecting…';
		this.titleEl = title;
		header.appendChild(title);

		const fsBtn = document.createElement('button');
		fsBtn.className = 'header-btn fs';
		fsBtn.type = 'button';
		fsBtn.title = 'Toggle fullscreen';
		fsBtn.innerHTML = ICON_FULLSCREEN_ENTER;
		fsBtn.addEventListener('click', () => this.toggleFullscreen());
		this.fullscreenBtn = fsBtn;
		header.appendChild(fsBtn);

		const endBtn = document.createElement('button');
		endBtn.className = 'header-btn end';
		endBtn.type = 'button';
		endBtn.title = 'End call';
		endBtn.innerHTML = ICON_HANGUP;
		endBtn.addEventListener('click', () => this.endCall());
		this.endBtn = endBtn;
		header.appendChild(endBtn);

		header.addEventListener('pointerdown', this.handlePointerDown);

		root.appendChild(header);

		// Stage
		const stage = document.createElement('div');
		stage.className = 'stage';

		const remoteVideo = document.createElement('video');
		remoteVideo.className = 'remote';
		remoteVideo.autoplay = true;
		remoteVideo.playsInline = true;
		this.remoteVideoEl = remoteVideo;
		stage.appendChild(remoteVideo);

		const remoteAudio = document.createElement('audio');
		remoteAudio.autoplay = true;
		this.remoteAudioEl = remoteAudio;
		stage.appendChild(remoteAudio);

		const status = document.createElement('div');
		status.className = 'status';
		status.textContent = 'Connecting to the agent…';
		this.statusEl = status;
		stage.appendChild(status);

		const pip = document.createElement('div');
		pip.className = 'pip';
		const localVideo = document.createElement('video');
		localVideo.autoplay = true;
		localVideo.playsInline = true;
		localVideo.muted = true;
		this.localVideoEl = localVideo;
		pip.appendChild(localVideo);
		this.pipEl = pip;
		stage.appendChild(pip);

		root.appendChild(stage);

		// Footer controls
		const footer = document.createElement('div');
		footer.className = 'footer';

		const micBtn = document.createElement('button');
		micBtn.className = 'ctrl-btn';
		micBtn.type = 'button';
		micBtn.title = 'Mute microphone';
		micBtn.innerHTML = ICON_MIC_ON;
		micBtn.addEventListener('click', () => this.toggleMic());
		this.micBtn = micBtn;
		footer.appendChild(micBtn);

		const camBtn = document.createElement('button');
		camBtn.className = 'ctrl-btn';
		camBtn.type = 'button';
		camBtn.title = 'Turn camera off';
		camBtn.innerHTML = ICON_CAM_ON;
		camBtn.addEventListener('click', () => this.toggleCam());
		this.camBtn = camBtn;
		footer.appendChild(camBtn);

		root.appendChild(footer);

		shadow.appendChild(root);
		document.body.appendChild(host);

		void this.connect();
	}

	unmount(): void {
		this.intentionalDisconnect = true;
		if (this.room) {
			try {
				this.room.disconnect();
			} catch {
				/* swallow */
			}
			this.room = null;
		}
		if (this.headerEl) {
			this.headerEl.removeEventListener('pointerdown', this.handlePointerDown);
		}
		this.detachDragListeners();
		this.host?.remove();
		this.host = null;
		this.shadow = null;
		this.headerEl = null;
		this.remoteVideoEl = null;
		this.remoteAudioEl = null;
		this.localVideoEl = null;
		this.statusEl = null;
		this.pipEl = null;
	}

	private async connect(): Promise<void> {
		const url = this.session.sessionUrl;
		const token = this.session.sessionToken;
		if (!url || !token) {
			this.showStatus('Missing LiveKit credentials. Cannot start call.');
			return;
		}

		const room = new Room({ adaptiveStream: true, dynacast: true });
		this.room = room;

		room.on(RoomEvent.TrackSubscribed, (track: RemoteTrack) => {
			if (track.kind === Track.Kind.Video) {
				this.remoteVideoTrack = track as RemoteVideoTrack;
				if (this.remoteVideoEl) (track as RemoteVideoTrack).attach(this.remoteVideoEl);
				this.hideStatus();
				this.setTitle('Call in progress');
				if (!this.callStartFired) {
					this.callStartFired = true;
					this.callbacks.onCallStart();
				}
			} else if (track.kind === Track.Kind.Audio) {
				this.remoteAudioTrack = track as RemoteAudioTrack;
				if (this.remoteAudioEl) (track as RemoteAudioTrack).attach(this.remoteAudioEl);
			}
		});

		room.on(RoomEvent.TrackUnsubscribed, (track: RemoteTrack) => {
			try {
				track.detach();
			} catch {
				/* swallow */
			}
			if (track.kind === Track.Kind.Video && this.remoteVideoTrack === track) {
				this.remoteVideoTrack = null;
				this.showStatus('Waiting for video…');
			}
			if (track.kind === Track.Kind.Audio && this.remoteAudioTrack === track) {
				this.remoteAudioTrack = null;
			}
		});

		room.on(RoomEvent.LocalTrackPublished, (pub: LocalTrackPublication) => {
			if (
				pub.kind === Track.Kind.Video &&
				pub.source === Track.Source.Camera &&
				pub.videoTrack &&
				this.localVideoEl
			) {
				this.localVideoTrack = pub.videoTrack;
				pub.videoTrack.attach(this.localVideoEl);
			}
		});

		room.on(RoomEvent.LocalTrackUnpublished, (pub: LocalTrackPublication) => {
			if (
				pub.kind === Track.Kind.Video &&
				pub.source === Track.Source.Camera &&
				this.localVideoTrack
			) {
				try {
					this.localVideoTrack.detach();
				} catch {
					/* swallow */
				}
				this.localVideoTrack = null;
			}
		});

		room.on(RoomEvent.Disconnected, () => {
			if (!this.intentionalDisconnect) {
				this.callbacks.onCallEnd();
				this.unmount();
			}
		});

		try {
			await room.connect(url, token);
			await room.localParticipant.setMicrophoneEnabled(true);
			await room.localParticipant.setCameraEnabled(true);
			this.setTitle('Connected');
		} catch (err) {
			const reason = err instanceof Error ? err.message : 'unknown error';
			this.showStatus(`Could not connect: ${reason}`);
		}
	}

	private endCall(): void {
		this.callbacks.onCallEnd();
		this.unmount();
	}

	private toggleFullscreen(): void {
		this.fullscreen = !this.fullscreen;
		if (!this.host) return;
		if (this.fullscreen) {
			this.host.classList.add('fullscreen');
			if (this.fullscreenBtn) this.fullscreenBtn.innerHTML = ICON_FULLSCREEN_EXIT;
		} else {
			this.host.classList.remove('fullscreen');
			if (this.fullscreenBtn) this.fullscreenBtn.innerHTML = ICON_FULLSCREEN_ENTER;
		}
	}

	private toggleMic(): void {
		if (!this.room) return;
		this.micMuted = !this.micMuted;
		void this.room.localParticipant.setMicrophoneEnabled(!this.micMuted);
		if (this.micBtn) {
			this.micBtn.innerHTML = this.micMuted ? ICON_MIC_OFF : ICON_MIC_ON;
			this.micBtn.classList.toggle('off', this.micMuted);
		}
	}

	private toggleCam(): void {
		if (!this.room) return;
		this.camOff = !this.camOff;
		void this.room.localParticipant.setCameraEnabled(!this.camOff);
		if (this.camBtn) {
			this.camBtn.innerHTML = this.camOff ? ICON_CAM_OFF : ICON_CAM_ON;
			this.camBtn.classList.toggle('off', this.camOff);
		}
	}

	private setTitle(text: string): void {
		if (this.titleEl) this.titleEl.textContent = text;
	}

	private showStatus(text: string): void {
		if (!this.statusEl) return;
		this.statusEl.textContent = text;
		this.statusEl.style.display = '';
	}

	private hideStatus(): void {
		if (this.statusEl) this.statusEl.style.display = 'none';
	}

	private handlePointerDown = (event: PointerEvent): void => {
		if (this.fullscreen) return;
		if (event.target instanceof Element && event.target.closest('.header-btn')) return;
		if (!this.host) return;

		if (!this.positionInit) {
			const rect = this.host.getBoundingClientRect();
			this.position = { x: rect.left, y: rect.top };
			this.positionInit = true;
			this.applyPosition();
		}

		this.drag = {
			kind: 'pointer',
			pointerId: event.pointerId,
			startX: event.clientX,
			startY: event.clientY,
			basePos: { ...this.position }
		};
		this.headerEl?.classList.add('dragging');
		try {
			this.headerEl?.setPointerCapture(event.pointerId);
		} catch {
			/* swallow */
		}
		window.addEventListener('pointermove', this.handlePointerMove);
		window.addEventListener('pointerup', this.handlePointerUp);
		window.addEventListener('pointercancel', this.handlePointerUp);
	};

	private handlePointerMove = (event: PointerEvent): void => {
		if (this.drag.kind !== 'pointer' || event.pointerId !== this.drag.pointerId) return;
		const dx = event.clientX - this.drag.startX;
		const dy = event.clientY - this.drag.startY;
		const maxX = window.innerWidth - DEFAULT_WIDTH - MIN_MARGIN;
		const maxY = window.innerHeight - DEFAULT_HEIGHT - MIN_MARGIN;
		this.position = {
			x: Math.min(Math.max(MIN_MARGIN, this.drag.basePos.x + dx), Math.max(MIN_MARGIN, maxX)),
			y: Math.min(Math.max(MIN_MARGIN, this.drag.basePos.y + dy), Math.max(MIN_MARGIN, maxY))
		};
		this.applyPosition();
	};

	private handlePointerUp = (event: PointerEvent): void => {
		if (this.drag.kind !== 'pointer' || event.pointerId !== this.drag.pointerId) return;
		try {
			this.headerEl?.releasePointerCapture(this.drag.pointerId);
		} catch {
			/* swallow */
		}
		this.drag = { kind: 'idle' };
		this.headerEl?.classList.remove('dragging');
		this.detachDragListeners();
	};

	private detachDragListeners(): void {
		window.removeEventListener('pointermove', this.handlePointerMove);
		window.removeEventListener('pointerup', this.handlePointerUp);
		window.removeEventListener('pointercancel', this.handlePointerUp);
	}

	private applyPosition(): void {
		if (!this.host) return;
		this.host.style.setProperty('--ux-x', `${this.position.x}px`);
		this.host.style.setProperty('--ux-y', `${this.position.y}px`);
	}
}
