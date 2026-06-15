// Customer-side cobrowsing join API client.
//
// Wraps POST /api/v1/public/widget/cobrowsing/join — the customer-join
// endpoint discovered in CB-02 §4. The server response (`CustomerJoinResponse`
// in openapi.yaml) carries the session id, relay JWT, relay URL, and the
// per-org masking config used by the DOM observer (CB-13/14).

import { apiV1Url } from '../apiUrl';

export interface MaskingConfig {
	mask_selectors: string[];
	block_selectors: string[];
	auto_detect_credit_cards: boolean;
	auto_detect_ssn: boolean;
	auto_detect_email: boolean;
	auto_detect_phone: boolean;
}

export interface CustomerJoinResponse {
	session_id: string;
	relay_token: string;
	relay_url: string;
	masking_config: MaskingConfig;
}

export type CustomerJoinErrorCode =
	| 'cobrowsing_session_not_found'
	| 'cobrowsing_invalid_invitation'
	| 'cobrowsing_session_ended'
	| 'cobrowsing_relay_unauthorized'
	| 'cobrowsing_protocol_version_mismatch'
	| 'network';

export class CustomerJoinError extends Error {
	readonly code: CustomerJoinErrorCode;
	readonly status?: number;

	constructor(code: CustomerJoinErrorCode, message: string, status?: number) {
		super(message);
		this.name = 'CustomerJoinError';
		this.code = code;
		this.status = status;
	}
}

interface ProblemDetails {
	type?: string;
	title?: string;
	status?: number;
	detail?: string;
	code?: string;
}

function mapErrorCode(status: number, problem: ProblemDetails | null): CustomerJoinErrorCode {
	const code = problem?.code ?? '';
	switch (code) {
		case 'cobrowsing_session_not_found':
		case 'cobrowsing_invalid_invitation':
		case 'cobrowsing_session_ended':
		case 'cobrowsing_relay_unauthorized':
		case 'cobrowsing_protocol_version_mismatch':
			return code;
	}
	if (status === 404) return 'cobrowsing_session_not_found';
	if (status === 401 || status === 403) return 'cobrowsing_relay_unauthorized';
	if (status === 410) return 'cobrowsing_session_ended';
	if (status === 426) return 'cobrowsing_protocol_version_mismatch';
	return 'cobrowsing_invalid_invitation';
}

/**
 * Exchange an invitation token for a relay JWT.
 *
 * Surfaces typed errors via `CustomerJoinError`. Network failures
 * (fetch throws / abort) become `code = 'network'`.
 */
export async function joinAsCustomer(
	apiUrl: string,
	invitationToken: string,
	signal?: AbortSignal
): Promise<CustomerJoinResponse> {
	let res: Response;
	try {
		res = await fetch(`${apiV1Url(apiUrl)}/public/widget/cobrowsing/join`, {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				Accept: 'application/json'
			},
			body: JSON.stringify({
				invitation_token: invitationToken,
				url: typeof window !== 'undefined' ? window.location.href : null,
				user_agent: typeof navigator !== 'undefined' ? navigator.userAgent : null
			}),
			signal
		});
	} catch (err) {
		throw new CustomerJoinError('network', `Customer-join request failed: ${String(err)}`);
	}

	if (res.ok) {
		return (await res.json()) as CustomerJoinResponse;
	}

	let problem: ProblemDetails | null = null;
	try {
		problem = (await res.json()) as ProblemDetails;
	} catch {
		problem = null;
	}
	const code = mapErrorCode(res.status, problem);
	const detail = problem?.detail ?? problem?.title ?? `Customer join failed (${res.status})`;
	throw new CustomerJoinError(code, detail, res.status);
}
