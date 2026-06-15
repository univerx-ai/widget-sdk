export { WidgetClient } from './WidgetClient';
export type {
	WidgetConfig,
	WidgetConfigFull,
	WidgetPosition,
	WidgetEvent,
	WidgetEventCallback,
	VideoHandoffStrategy,
	FormDefinition,
	FormFieldDefinition,
	FormFieldType,
	QueueTicket,
	QueueSessionReady
} from './types';

export * as cobrowsing from './cobrowsing';
export * as appointments from './appointments';

export { AppointmentFlow } from './services/AppointmentFlow';
export type {
	AppointmentFlowState,
	AppointmentFlowEvent,
	AppointmentFlowOptions
} from './services/AppointmentFlow';

export { resolveStrings, normalizeLocale } from './i18n';
export type { WidgetLocale, WidgetStrings, WidgetStatusLabels } from './i18n';
