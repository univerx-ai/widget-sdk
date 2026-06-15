import { describe, it, expect, vi } from 'vitest';
import { attachInvitationListener, COBROWSING_DATA_TOPIC } from '../cobrowsing/invitation';
import type { Room, RemoteParticipant } from 'livekit-client';

/**
 * Build a minimal Room stub whose `on(event, listener)` records the
 * handler so the test can fire it manually.
 */
function makeRoomStub() {
	const handlers = new Map<string, (...args: unknown[]) => void>();
	const room = {
		on(event: string, listener: (...args: unknown[]) => void) {
			handlers.set(event, listener);
			return this;
		},
		off(event: string) {
			handlers.delete(event);
			return this;
		},
		emit(event: string, ...args: unknown[]) {
			const h = handlers.get(event);
			if (h) h(...args);
		},
		hasListener(event: string) {
			return handlers.has(event);
		}
	};
	return room;
}

function makeParticipant(metadata?: string, identity = 'agent:42'): RemoteParticipant {
	return { identity, metadata } as unknown as RemoteParticipant;
}

function encodePayload(obj: unknown): Uint8Array {
	return new TextEncoder().encode(JSON.stringify(obj));
}

describe('attachInvitationListener', () => {
	it('surfaces an invitation when topic, type, and publisher role all match', () => {
		const room = makeRoomStub();
		const onInvitation = vi.fn();
		attachInvitationListener({
			liveKitRoom: room as unknown as Room,
			onInvitation
		});

		room.emit(
			'dataReceived',
			encodePayload({
				type: 'cobrowsing.invite',
				invitation_token: 'inv-token-abc',
				session_id: 'sess-1',
				expires_at: '2030-01-01T00:00:00Z'
			}),
			makeParticipant(JSON.stringify({ role: 'agent' }), 'agent:1'),
			undefined,
			COBROWSING_DATA_TOPIC
		);

		expect(onInvitation).toHaveBeenCalledTimes(1);
		expect(onInvitation).toHaveBeenCalledWith({
			type: 'cobrowsing.invite',
			invitation_token: 'inv-token-abc',
			session_id: 'sess-1',
			expires_at: '2030-01-01T00:00:00Z'
		});
	});

	it('accepts identities prefixed with "agent:" when metadata is absent', () => {
		const room = makeRoomStub();
		const onInvitation = vi.fn();
		attachInvitationListener({
			liveKitRoom: room as unknown as Room,
			onInvitation
		});

		room.emit(
			'dataReceived',
			encodePayload({ type: 'cobrowsing.invite', invitation_token: 'tok' }),
			makeParticipant(undefined, 'agent:7'),
			undefined,
			COBROWSING_DATA_TOPIC
		);

		expect(onInvitation).toHaveBeenCalledTimes(1);
	});

	it('ignores publishers whose metadata does not identify them as agents', () => {
		const room = makeRoomStub();
		const onInvitation = vi.fn();
		attachInvitationListener({
			liveKitRoom: room as unknown as Room,
			onInvitation
		});

		room.emit(
			'dataReceived',
			encodePayload({ type: 'cobrowsing.invite', invitation_token: 'tok' }),
			makeParticipant(JSON.stringify({ role: 'customer' }), 'customer:1'),
			undefined,
			COBROWSING_DATA_TOPIC
		);

		expect(onInvitation).not.toHaveBeenCalled();
	});

	it('ignores DataReceived events on a different topic', () => {
		const room = makeRoomStub();
		const onInvitation = vi.fn();
		attachInvitationListener({
			liveKitRoom: room as unknown as Room,
			onInvitation
		});

		room.emit(
			'dataReceived',
			encodePayload({ type: 'cobrowsing.invite', invitation_token: 'tok' }),
			makeParticipant(undefined, 'agent:1'),
			undefined,
			'chat'
		);

		expect(onInvitation).not.toHaveBeenCalled();
	});

	it('ignores payloads of the wrong message type', () => {
		const room = makeRoomStub();
		const onInvitation = vi.fn();
		attachInvitationListener({
			liveKitRoom: room as unknown as Room,
			onInvitation
		});

		room.emit(
			'dataReceived',
			encodePayload({ type: 'something.else', invitation_token: 'tok' }),
			makeParticipant(undefined, 'agent:1'),
			undefined,
			COBROWSING_DATA_TOPIC
		);

		expect(onInvitation).not.toHaveBeenCalled();
	});

	it('ignores malformed JSON payloads', () => {
		const room = makeRoomStub();
		const onInvitation = vi.fn();
		attachInvitationListener({
			liveKitRoom: room as unknown as Room,
			onInvitation
		});

		room.emit(
			'dataReceived',
			new TextEncoder().encode('{not json'),
			makeParticipant(undefined, 'agent:1'),
			undefined,
			COBROWSING_DATA_TOPIC
		);

		expect(onInvitation).not.toHaveBeenCalled();
	});

	it('disposer detaches the listener', () => {
		const room = makeRoomStub();
		const onInvitation = vi.fn();
		const dispose = attachInvitationListener({
			liveKitRoom: room as unknown as Room,
			onInvitation
		});

		expect(room.hasListener('dataReceived')).toBe(true);
		dispose();
		expect(room.hasListener('dataReceived')).toBe(false);
		// double-dispose is safe
		dispose();
	});
});
