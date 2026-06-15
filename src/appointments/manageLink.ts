// Self-service manage-link helpers (CS-13 §3).
//
// The server's confirmation email links the customer to:
//   {base_url}/appointments/{id}/manage?token={raw}
// (service.rs dispatch). The widget must resolve THAT exact shape — path-param
// `id`, raw access token in the `?token=` query — never a guessed
// `?appointment_id=&token=`.
//
// ACCESS-TOKEN SECRECY (CS-02 finding #3 / CS-18): the token rides in the URL
// by contract, so secrecy is about MITIGATION. After reading it we strip it
// from `window.history` (`replaceState`) so it doesn't linger in the address
// bar / back-stack, and inject a `no-referrer` policy so the token can't leak
// via the `Referer` header. These helpers never log the token.

/** Parsed self-service context from a manage URL. */
export interface ManageLinkContext {
	/** Appointment id (path param). */
	id: string;
	/** Raw per-appointment access token (query param) — secret. */
	accessToken: string;
}

/** Matches `/appointments/{id}/manage` (id is a path segment, any non-`/`). */
const MANAGE_PATH_RE = /\/appointments\/([^/]+)\/manage\/?$/;

/**
 * Parse a manage link of the canonical server shape
 * `{base}/appointments/{id}/manage?token={raw}`. Returns `null` when the URL is
 * not a manage link or the token is missing — callers fall back to the normal
 * booking entry. Accepts either a full URL string or a `Location`-like object.
 */
export function parseManageLink(
	source: string | { pathname: string; search: string }
): ManageLinkContext | null {
	let pathname: string;
	let search: string;
	if (typeof source === 'string') {
		try {
			// Use a base so relative strings still parse; absolute URLs ignore it.
			const url = new URL(source, 'https://placeholder.invalid');
			pathname = url.pathname;
			search = url.search;
		} catch {
			return null;
		}
	} else {
		pathname = source.pathname;
		search = source.search;
	}

	const match = MANAGE_PATH_RE.exec(pathname);
	if (!match) return null;

	const id = decodeURIComponent(match[1]);
	const token = new URLSearchParams(search).get('token');
	if (!id || !token) return null;

	return { id, accessToken: token };
}

/**
 * Build a manage link in the server's exact format. `base` defaults to the
 * current page origin; the canonical link customers receive is the one in the
 * server's confirmation email — this is a convenience link using the same
 * shape so the in-flow confirmation can offer a re-entry point.
 */
export function buildManageLink(base: string, id: string, accessToken: string): string {
	const trimmed = base.replace(/\/+$/, '');
	return `${trimmed}/appointments/${encodeURIComponent(id)}/manage?token=${encodeURIComponent(accessToken)}`;
}

/**
 * Strip the `?token=` param from the current URL via `history.replaceState`
 * (and any other params left intact) so the secret doesn't linger in the
 * address bar or back-stack. No-op when `history`/`location` are unavailable.
 */
export function stripTokenFromHistory(): void {
	if (typeof window === 'undefined' || !window.history?.replaceState || !window.location) {
		return;
	}
	try {
		const url = new URL(window.location.href);
		if (!url.searchParams.has('token')) return;
		url.searchParams.delete('token');
		const search = url.searchParams.toString();
		const next = `${url.pathname}${search ? `?${search}` : ''}${url.hash}`;
		window.history.replaceState(window.history.state, '', next);
	} catch {
		// Best-effort — never throw from a mitigation step.
	}
}

/**
 * Best-effort referrer mitigation for the manage page: the widget cannot set a
 * `Referrer-Policy` HTTP header, so it injects `<meta name="referrer"
 * content="no-referrer">` to keep the token out of outbound `Referer` headers.
 * No-op if a referrer meta tag already exists.
 */
export function installNoReferrerMeta(): void {
	if (typeof document === 'undefined') return;
	if (document.querySelector('meta[name="referrer"]')) return;
	const meta = document.createElement('meta');
	meta.setAttribute('name', 'referrer');
	meta.setAttribute('content', 'no-referrer');
	document.head?.appendChild(meta);
}
