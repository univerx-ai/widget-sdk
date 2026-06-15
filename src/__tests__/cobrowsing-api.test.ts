import { describe, it, expect, vi, afterEach } from 'vitest';
import { joinAsCustomer, CustomerJoinError } from '../cobrowsing/api';

const SAMPLE: unknown = {
	session_id: '11111111-2222-3333-4444-555555555555',
	relay_token: 'header.payload.sig',
	relay_url: 'wss://relay.test/cobrowsing',
	masking_config: {
		mask_selectors: ['input[type=password]'],
		block_selectors: ['#secret'],
		auto_detect_credit_cards: true,
		auto_detect_ssn: true,
		auto_detect_email: false,
		auto_detect_phone: false
	}
};

function jsonResponse(body: unknown, status = 200): Response {
	return {
		ok: status >= 200 && status < 300,
		status,
		json: async () => body
	} as unknown as Response;
}

describe('joinAsCustomer', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('POSTs to the customer-join endpoint with invitation_token', async () => {
		const fetchMock = vi.fn().mockResolvedValue(jsonResponse(SAMPLE));
		vi.stubGlobal('fetch', fetchMock);

		const out = await joinAsCustomer('https://api.test.com', 'inv-abc');
		expect(out).toEqual(SAMPLE);

		expect(fetchMock).toHaveBeenCalledTimes(1);
		const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
		expect(url).toBe('https://api.test.com/api/v1/public/widget/cobrowsing/join');
		expect(init.method).toBe('POST');
		const body = JSON.parse(init.body as string) as { invitation_token: string };
		expect(body.invitation_token).toBe('inv-abc');
	});

	it('accepts an apiUrl that already includes /api/v1', async () => {
		const fetchMock = vi.fn().mockResolvedValue(jsonResponse(SAMPLE));
		vi.stubGlobal('fetch', fetchMock);

		await joinAsCustomer('https://api.test.com/api/v1', 'inv');
		const [url] = fetchMock.mock.calls[0] as [string];
		expect(url).toBe('https://api.test.com/api/v1/public/widget/cobrowsing/join');
	});

	it('maps ProblemDetails.code "cobrowsing_invalid_invitation" to a typed error', async () => {
		vi.stubGlobal(
			'fetch',
			vi
				.fn()
				.mockResolvedValue(
					jsonResponse({ code: 'cobrowsing_invalid_invitation', detail: 'bad token' }, 400)
				)
		);
		await expect(joinAsCustomer('https://api.test.com', 'inv')).rejects.toMatchObject({
			name: 'CustomerJoinError',
			code: 'cobrowsing_invalid_invitation',
			status: 400
		});
	});

	it('maps 410 Gone to cobrowsing_session_ended when ProblemDetails is missing', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue({
				ok: false,
				status: 410,
				json: async () => {
					throw new Error('not json');
				}
			} as unknown as Response)
		);
		await expect(joinAsCustomer('https://api.test.com', 'inv')).rejects.toMatchObject({
			code: 'cobrowsing_session_ended'
		});
	});

	it('maps 426 Upgrade Required to cobrowsing_protocol_version_mismatch', async () => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({}, 426)));
		await expect(joinAsCustomer('https://api.test.com', 'inv')).rejects.toMatchObject({
			code: 'cobrowsing_protocol_version_mismatch'
		});
	});

	it('wraps fetch failure as a `network` error', async () => {
		vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('boom')));
		const err = await joinAsCustomer('https://api.test.com', 'inv').catch((e) => e);
		expect(err).toBeInstanceOf(CustomerJoinError);
		expect(err.code).toBe('network');
	});
});
