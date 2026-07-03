import { WidgetClient } from './WidgetClient';

/**
 * Auto-initialization embed script.
 *
 * Usage:
 *   <script src="https://cdn.univerx.ai/widget.js"
 *           data-widget-key="wk_…"
 *           async defer></script>
 *
 * The script auto-detects `data-widget-key` from its own script tag
 * and creates a WidgetClient instance.
 *
 * Manual initialization is also supported:
 *   const widget = new UniversxWidget({ widgetKey: 'wk_…' });
 *   widget.init();
 */

function autoInit(): void {
	// Find the script tag that loaded this file
	const scripts = document.querySelectorAll('script[data-widget-key]');
	const scriptTag = scripts[scripts.length - 1];

	if (!scriptTag) return;

	const widgetKey = scriptTag.getAttribute('data-widget-key');
	if (!widgetKey) return;

	const config: ConstructorParameters<typeof WidgetClient>[0] = { widgetKey };

	// Read optional data attributes
	const apiUrl = scriptTag.getAttribute('data-api-url');
	if (apiUrl) config.apiUrl = apiUrl;

	const position = scriptTag.getAttribute('data-position');
	if (position === 'bottom-right' || position === 'bottom-left') config.position = position;

	const primaryColor = scriptTag.getAttribute('data-primary-color');
	if (primaryColor) config.primaryColor = primaryColor;

	const greeting = scriptTag.getAttribute('data-greeting');
	if (greeting) config.greeting = greeting;

	const videoHandoff = scriptTag.getAttribute('data-video-handoff');
	if (videoHandoff === 'embedded' || videoHandoff === 'new-tab') config.videoHandoff = videoHandoff;

	const widget = new WidgetClient(config);
	widget.init();
}

/**
 * Install the auto-initializer: runs immediately if the DOM is already
 * ready, otherwise waits for DOMContentLoaded. Called by the IIFE bundle
 * entry (`embed-entry.ts`) so the script-tag embed works without any
 * manual setup; the ESM build never calls this.
 */
export function installAutoInit(): void {
	if (document.readyState === 'loading') {
		document.addEventListener('DOMContentLoaded', autoInit);
	} else {
		autoInit();
	}
}
