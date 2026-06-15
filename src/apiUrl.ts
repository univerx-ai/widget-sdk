/**
 * Resolve the API base URL to a `/api/v1`-suffixed root.
 * Accepts both `https://api.example.com` and `https://api.example.com/api/v1`.
 */
export function apiV1Url(apiUrl: string): string {
	const trimmed = apiUrl.replace(/\/+$/, '');
	if (trimmed.endsWith('/api/v1')) return trimmed;
	return `${trimmed}/api/v1`;
}
