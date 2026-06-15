import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { CallOverlay } from '../components/CallOverlay';
import type { QueueSessionReady, ResolvedWidgetConfigFull } from '../types';

const roomState = vi.hoisted(() => ({
	instances: [] as Array<{
		connect: ReturnType<typeof vi.fn>;
		disconnect: ReturnType<typeof vi.fn>;
		on: ReturnType<typeof vi.fn>;
		localParticipant: {
			setMicrophoneEnabled: ReturnType<typeof vi.fn>;
			setCameraEnabled: ReturnType<typeof vi.fn>;
		};
	}>
}));

vi.mock('livekit-client', () => ({
	Room: class {
		connect = vi.fn().mockResolvedValue(undefined);
		disconnect = vi.fn();
		on = vi.fn().mockReturnThis();
		localParticipant = {
			setMicrophoneEnabled: vi.fn().mockResolvedValue(undefined),
			setCameraEnabled: vi.fn().mockResolvedValue(undefined)
		};
		constructor() {
			roomState.instances.push(this);
		}
	},
	RoomEvent: {
		TrackSubscribed: 'TrackSubscribed',
		TrackUnsubscribed: 'TrackUnsubscribed',
		LocalTrackPublished: 'LocalTrackPublished',
		LocalTrackUnpublished: 'LocalTrackUnpublished',
		Disconnected: 'Disconnected'
	},
	Track: {
		Kind: { Video: 'video', Audio: 'audio' },
		Source: { Camera: 'camera', Microphone: 'microphone' }
	}
}));

const config: ResolvedWidgetConfigFull = {
	widgetKey: 'wk_test',
	apiUrl: 'https://api.test.com/api/v1',
	position: 'bottom-right',
	greeting: 'Hello',
	primaryColor: '#4F46E5',
	fontFamily: 'system',
	borderRadius: 'md',
	buttonShape: 'rounded',
	darkMode: false,
	videoHandoff: 'new-tab',
	locale: 'en'
};

const session: QueueSessionReady = {
	sessionId: 'session-1',
	sessionUrl: 'wss://livekit.test',
	sessionToken: 'visitor-token'
};

function findOverlayHost(): HTMLElement | null {
	return document.querySelector('[data-univerx-call-overlay]');
}

describe('CallOverlay', () => {
	beforeEach(() => {
		document.body.innerHTML = '';
		roomState.instances = [];
	});

	afterEach(() => {
		document.body.innerHTML = '';
	});

	it('mounts at document.body and triggers a LiveKit Room connect', async () => {
		const overlay = new CallOverlay(config, session, {
			onCallStart: vi.fn(),
			onCallEnd: vi.fn()
		});

		overlay.mount();
		await Promise.resolve();
		await Promise.resolve();

		const host = findOverlayHost();
		expect(host).not.toBeNull();
		expect(host?.parentElement).toBe(document.body);
		expect(roomState.instances).toHaveLength(1);
		expect(roomState.instances[0].connect).toHaveBeenCalledWith(
			'wss://livekit.test',
			'visitor-token'
		);
		overlay.unmount();
	});

	it('toggles the fullscreen class on the host when the fullscreen button is clicked', async () => {
		const overlay = new CallOverlay(config, session, {
			onCallStart: vi.fn(),
			onCallEnd: vi.fn()
		});
		overlay.mount();
		await Promise.resolve();

		const host = findOverlayHost();
		expect(host).not.toBeNull();
		// Shadow root is closed; query via the rendered button in light DOM is
		// impossible. Reach into the overlay's privately-held button instead.
		const fsBtn = (overlay as unknown as { fullscreenBtn: HTMLButtonElement | null }).fullscreenBtn;
		expect(fsBtn).not.toBeNull();

		fsBtn?.click();
		expect(host?.classList.contains('fullscreen')).toBe(true);

		fsBtn?.click();
		expect(host?.classList.contains('fullscreen')).toBe(false);

		overlay.unmount();
	});

	it('updates the position CSS vars on pointer drag', async () => {
		const overlay = new CallOverlay(config, session, {
			onCallStart: vi.fn(),
			onCallEnd: vi.fn()
		});
		overlay.mount();
		await Promise.resolve();

		const host = findOverlayHost() as HTMLElement;
		const headerEl = (overlay as unknown as { headerEl: HTMLDivElement | null }).headerEl;
		expect(headerEl).not.toBeNull();

		// Pointer events on a non-button area of the header
		const dispatch = (type: string, init: Partial<PointerEvent>) => {
			const ev = new PointerEvent(type, {
				bubbles: true,
				pointerId: 1,
				...init
			});
			if (type === 'pointerdown') headerEl!.dispatchEvent(ev);
			else window.dispatchEvent(ev);
		};

		dispatch('pointerdown', { clientX: 200, clientY: 200 });
		dispatch('pointermove', { clientX: 260, clientY: 240 });

		expect(host.style.getPropertyValue('--ux-x')).not.toBe('');
		expect(host.style.getPropertyValue('--ux-y')).not.toBe('');

		dispatch('pointerup', { clientX: 260, clientY: 240 });
		overlay.unmount();
	});

	it('end-call button disconnects the room and fires onCallEnd', async () => {
		const onCallEnd = vi.fn();
		const overlay = new CallOverlay(config, session, {
			onCallStart: vi.fn(),
			onCallEnd
		});
		overlay.mount();
		await Promise.resolve();
		await Promise.resolve();

		const endBtn = (overlay as unknown as { endBtn: HTMLButtonElement | null }).endBtn;
		expect(endBtn).not.toBeNull();
		endBtn?.click();

		expect(onCallEnd).toHaveBeenCalledOnce();
		expect(roomState.instances[0].disconnect).toHaveBeenCalledOnce();
		expect(findOverlayHost()).toBeNull();
	});

	it('shows an error status when sessionUrl or sessionToken is missing', async () => {
		const overlay = new CallOverlay(
			config,
			{ sessionId: 'session-1' },
			{
				onCallStart: vi.fn(),
				onCallEnd: vi.fn()
			}
		);
		overlay.mount();
		await Promise.resolve();

		const statusEl = (overlay as unknown as { statusEl: HTMLDivElement | null }).statusEl;
		expect(statusEl?.textContent ?? '').toMatch(/Missing LiveKit credentials/);
		expect(roomState.instances).toHaveLength(0);

		overlay.unmount();
	});
});
