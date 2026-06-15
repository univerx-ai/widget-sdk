import { apiV1Url } from '../apiUrl';

/** Coarse classification used by the lifecycle gate. */
export type QueueLifecycleStatus = 'waiting' | 'assigned' | 'in_progress' | 'terminal' | 'unknown';

export interface QueueLifecycleOptions {
	/** Base API URL (matches `ResolvedWidgetConfig.apiUrl`). */
	apiUrl: string;
	/** The ticket whose lifecycle we're tracking. */
	ticketId: string;
	/**
	 * Bearer token to authenticate the abandon request. `sendBeacon` cannot
	 * attach custom headers, so the CL-07 abandon route relies on the same
	 * widget session cookie path used by the SSE stream — the token is held
	 * here as a future fallback (e.g. for a query-token variant).
	 */
	sessionToken: string;
	/** Returns the current ticket status — used to decide whether to abandon. */
	getStatus: () => QueueLifecycleStatus;
	/** Optional: called after a successful sendBeacon (tests / instrumentation). */
	onAbandon?: () => void;
}

/**
 * Send a fire-and-forget abandon beacon. Returns whether the browser
 * accepted the beacon for delivery; an empty `text/plain` body lets the
 * browser keep the request in the "simple request" CORS lane (no preflight
 * on unload, where preflights are dropped anyway).
 */
export function fireAbandonBeacon(apiUrl: string, ticketId: string): boolean {
	if (typeof navigator === 'undefined' || typeof navigator.sendBeacon !== 'function') {
		return false;
	}
	const url = `${apiV1Url(apiUrl)}/public/widget/queue/abandon/${encodeURIComponent(ticketId)}`;
	const body = new Blob([], { type: 'text/plain' });
	return navigator.sendBeacon(url, body);
}

/**
 * Installs pagehide / beforeunload / visibilitychange handlers that fire a
 * sendBeacon to the server's abandon endpoint when the page is going away
 * while the ticket is still waiting. Returns a disposer that removes all
 * three handlers.
 *
 * Trigger order rationale:
 *   - pagehide is the most reliable across browsers (especially iOS Safari,
 *     where beforeunload is throttled / suppressed).
 *   - beforeunload covers desktop close-tab / refresh.
 *   - visibilitychange === 'hidden' covers mobile background-on-pause.
 *
 * sendBeacon is queued by the browser and survives the page transition
 * (unlike a normal fetch which is cancelled on unload).
 */
export function installQueueLifecycle(opts: QueueLifecycleOptions): () => void {
	// Auth-gated abandon: see options doc — sessionToken kept on the options
	// shape for a future query-token fallback.
	void opts.sessionToken;

	const fire = (): void => {
		const status = opts.getStatus();
		// Once a ticket is assigned/in_progress, the call is real and LiveKit
		// owns the disconnect path (CL-09) — do not abandon.
		if (status !== 'waiting') return;
		if (fireAbandonBeacon(opts.apiUrl, opts.ticketId)) {
			opts.onAbandon?.();
		}
	};

	const onPagehide = (): void => fire();
	const onBeforeunload = (): void => fire();
	const onVisibility = (): void => {
		if (document.visibilityState === 'hidden') fire();
	};

	window.addEventListener('pagehide', onPagehide);
	window.addEventListener('beforeunload', onBeforeunload);
	document.addEventListener('visibilitychange', onVisibility);

	return () => {
		window.removeEventListener('pagehide', onPagehide);
		window.removeEventListener('beforeunload', onBeforeunload);
		document.removeEventListener('visibilitychange', onVisibility);
	};
}

export interface QueueHeartbeatOptions {
	/** Base API URL (matches `ResolvedWidgetConfig.apiUrl`). */
	apiUrl: string;
	/** The ticket whose liveness we're publishing. */
	ticketId: string;
	/** Bearer token attached to the heartbeat POST. */
	sessionToken: string;
	/** Polling interval in milliseconds. Pipeline default: 15000. */
	intervalMs?: number;
	/** Returns whether the ticket is still in a state worth heartbeating. */
	isActive: () => boolean;
	/** Optional callback for tests / instrumentation. */
	onTick?: (ok: boolean) => void;
}

/**
 * Posts a heartbeat to the server every `intervalMs` while the ticket is
 * active. Returns a disposer that stops the timer. Failures are silent —
 * the server-side `caller_presence_timeout` job is the source of truth, the
 * heartbeat is just a freshness signal.
 *
 * Pauses while document is hidden (browser throttles timers on backgrounded
 * tabs anyway, and a backgrounded tab that hasn't been hidden long enough
 * to abandon is acceptably represented by the 30s server grace window).
 * Fires one immediate tick on install so a freshly-mounted widget doesn't
 * wait the full interval before its first liveness signal, and one more
 * when visibility returns from hidden to visible.
 */
export function installQueueHeartbeat(opts: QueueHeartbeatOptions): () => void {
	const interval = opts.intervalMs ?? 15_000;
	const url = `${apiV1Url(opts.apiUrl)}/public/widget/queue/heartbeat/${encodeURIComponent(opts.ticketId)}`;

	let cancelled = false;

	const tick = async (): Promise<void> => {
		if (cancelled) return;
		if (!opts.isActive()) return;
		if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
			return;
		}
		try {
			const res = await fetch(url, {
				method: 'POST',
				credentials: 'include',
				headers: { Authorization: `Bearer ${opts.sessionToken}` },
				keepalive: true
			});
			opts.onTick?.(res.ok);
		} catch {
			opts.onTick?.(false);
		}
	};

	const handle = window.setInterval(() => {
		void tick();
	}, interval);

	const onVisibilityResume = (): void => {
		if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
			void tick();
		}
	};
	document.addEventListener('visibilitychange', onVisibilityResume);

	void tick();

	return () => {
		cancelled = true;
		window.clearInterval(handle);
		document.removeEventListener('visibilitychange', onVisibilityResume);
	};
}
