// Widget SDK co-browsing public surface.
//
// Standalone — does not import from the agent's `$lib/realtime/`. The
// agent and widget keep parallel copies of the same canonical v1
// protocol (CB-12 spec §"Package layout"); cross-language byte equality
// is asserted by tests against the agent's __fixtures__/canonical-frames.json.

export {
	joinAsCustomer,
	CustomerJoinError,
	type CustomerJoinResponse,
	type CustomerJoinErrorCode,
	type MaskingConfig
} from './api';

export {
	attachInvitationListener,
	COBROWSING_DATA_TOPIC,
	COBROWSING_INVITE_TYPE,
	type InvitationListenerOptions,
	type CobrowsingInvitePayload
} from './invitation';

export {
	createRelayClient,
	protocolVersion,
	RelayProtocolError,
	type RelayClientOptions,
	type RelayClientHandle,
	type RelayConnectionStatus,
	type SendBinaryInput
} from './relayClient';

export {
	parseFrame,
	isKnownFrameType,
	FrameType,
	PROTOCOL_VERSION,
	HEADER_SIZE,
	HMAC_SIZE,
	MIN_FRAME_SIZE,
	MAX_PAYLOAD_SIZE,
	MAX_FRAME_SIZE,
	type RelayFrame,
	type ParsedRawFrame
} from './frameParser';

export { buildSignedFrame, type FrameBuilderInput } from './frameBuilder';

export { createHmacSession, HmacFailureTracker, type HmacSession } from './hmac';

export { SequenceTracker } from './sequence';

export { createMaskingEngine, type MaskingEngine } from './masking';

export {
	NodeIdAllocator,
	buildSnapshot,
	compressSnapshot,
	type SerializedNode,
	type SnapshotPayload,
	type BuildSnapshotOptions
} from './snapshot';

export {
	startObservers,
	encodeMutationFrame,
	type MutationFrame,
	type AddedMutation,
	type RemovedMutation,
	type AttrChangedMutation,
	type TextChangedMutation,
	type StartObserverOptions
} from './mutations';

export { startProducer, type ProducerHandle, type StartProducerOptions } from './producer';

export {
	startCursorEmitter,
	type CursorPayload,
	type CursorEmitterHandle,
	type StartCursorEmitterOptions
} from './emitters/cursor';
export {
	startScrollEmitter,
	type ScrollPayload,
	type ScrollEmitterHandle,
	type StartScrollEmitterOptions
} from './emitters/scroll';
export {
	startResizeEmitter,
	type ResizePayload,
	type ResizeEmitterHandle,
	type StartResizeEmitterOptions
} from './emitters/resize';
export {
	startAckHeartbeat,
	DEFAULT_ACK_INTERVAL_MS,
	type AckHeartbeatHandle,
	type StartAckHeartbeatOptions
} from './emitters/ack';
export {
	createInputHandler,
	type InputAction,
	type InputHandlerHandle,
	type InputHandlerOptions
} from './handlers/input';
