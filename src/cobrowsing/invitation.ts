// LiveKit data-channel listener for co-browsing invitations.
//
// CB-03 §9: the agent posts `{type:"cobrowsing.invite", invitation_token,
// session_id, expires_at}` to the LiveKit data channel on topic
// `"cobrowsing"`. The widget listens, validates the publisher is an
// agent (LiveKit participant metadata), and surfaces the token.

import { RoomEvent, type Room, type RemoteParticipant } from 'livekit-client';

export const COBROWSING_DATA_TOPIC = 'cobrowsing';
export const COBROWSING_INVITE_TYPE = 'cobrowsing.invite';

export interface CobrowsingInvitePayload {
	type: typeof COBROWSING_INVITE_TYPE;
	invitation_token: string;
	session_id?: string;
	expires_at?: string;
}

export interface InvitationListenerOptions {
	/** LiveKit JS SDK Room instance the widget is already connected to. */
	liveKitRoom: Room;
	/** Called once per accepted invitation. */
	onInvitation: (invitation: CobrowsingInvitePayload) => void;
}

/**
 * Identify a publisher as an agent.
 *
 * LiveKit metadata is opaque JSON; we accept either a `role` or `kind`
 * field of `"agent"`. Identities prefixed with `agent:` are accepted as
 * a fallback for environments that don't set metadata.
 */
function isAgentPublisher(participant: RemoteParticipant | undefined): boolean {
	if (!participant) return false;
	if (participant.identity?.startsWith('agent:')) return true;
	const meta = participant.metadata;
	if (!meta) return false;
	try {
		const parsed = JSON.parse(meta) as { role?: string; kind?: string };
		return parsed.role === 'agent' || parsed.kind === 'agent';
	} catch {
		return false;
	}
}

function parsePayload(bytes: Uint8Array): CobrowsingInvitePayload | null {
	let text: string;
	try {
		text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
	} catch {
		return null;
	}
	let obj: unknown;
	try {
		obj = JSON.parse(text);
	} catch {
		return null;
	}
	if (typeof obj !== 'object' || obj === null) return null;
	const candidate = obj as Partial<CobrowsingInvitePayload>;
	if (candidate.type !== COBROWSING_INVITE_TYPE) return null;
	if (typeof candidate.invitation_token !== 'string' || candidate.invitation_token.length === 0) {
		return null;
	}
	return {
		type: COBROWSING_INVITE_TYPE,
		invitation_token: candidate.invitation_token,
		session_id: typeof candidate.session_id === 'string' ? candidate.session_id : undefined,
		expires_at: typeof candidate.expires_at === 'string' ? candidate.expires_at : undefined
	};
}

/**
 * Attach a `RoomEvent.DataReceived` listener that surfaces validated
 * cobrowsing invitations. Returns a disposer; calling it is safe even
 * after the room disconnects.
 */
export function attachInvitationListener(opts: InvitationListenerOptions): () => void {
	const { liveKitRoom, onInvitation } = opts;

	const handler = (
		payload: Uint8Array,
		participant?: RemoteParticipant,
		_kind?: unknown,
		topic?: string
	): void => {
		if (topic !== COBROWSING_DATA_TOPIC) return;
		if (!isAgentPublisher(participant)) return;
		const invite = parsePayload(payload);
		if (!invite) return;
		onInvitation(invite);
	};

	liveKitRoom.on(RoomEvent.DataReceived, handler);
	let disposed = false;
	return () => {
		if (disposed) return;
		disposed = true;
		liveKitRoom.off(RoomEvent.DataReceived, handler);
	};
}
