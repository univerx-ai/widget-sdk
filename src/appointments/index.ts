// Widget SDK appointment-booking public surface.
//
// Standalone — imports only the SDK's own `apiUrl` helper, no `$lib/*`. The
// root index re-exports this as the `appointments` namespace
// (`import { appointments } from '@univerx/widget-sdk'`).

export {
	listSlots,
	bookAppointment,
	getAppointment,
	cancelAppointment,
	rescheduleAppointment,
	AppointmentError,
	type AppointmentErrorCode
} from './api';

export {
	CUSTOMER_SAFE_FIELDS,
	type AppointmentStatus,
	type TimeSlot,
	type BookAppointmentInput,
	type AppointmentBooked,
	type AppointmentView,
	type SlotsParams
} from './types';

export {
	parseManageLink,
	buildManageLink,
	stripTokenFromHistory,
	installNoReferrerMeta,
	type ManageLinkContext
} from './manageLink';
