# @univerx/widget-sdk

The embeddable Univerx widget — a floating bubble that drops a live queue,
video handoff, appointment booking and co-browsing flow onto any website.

Two ways to use it:

- **Drop-in `<script>`** — paste one tag, no build step. Best for most sites.
- **Typed client SDK** — `npm install` it and drive `WidgetClient` yourself, listen to events, build custom UI on top.

The widget renders inside a closed **Shadow DOM**, so it never inherits or
leaks your page's CSS, and it talks only to the Univerx API using the public
widget key — no secrets ship to the browser.

> **License:** [FSL-1.1-Apache-2.0](./LICENSE.md). You may use, modify and
> self-host this freely for any purpose **except** building a competing
> product. Each release converts to Apache-2.0 two years after it ships.

---

## Quick start — script tag (CDN)

Paste this before `</body>`, using the widget key from **Univerx → Admin →
Widgets**:

```html
<script
	src="https://cdn.jsdelivr.net/npm/@univerx/widget-sdk@0/dist/univerx-widget.js"
	data-widget-key="wk_live_xxxxxxxx"
	async
	defer
></script>
```

The bundle auto-initializes from its own `data-*` attributes:

| Attribute            | Default                  | Description                         |
| -------------------- | ------------------------ | ----------------------------------- |
| `data-widget-key`    | _(required)_             | Public widget key (`wk_…`)          |
| `data-api-url`       | `https://api.univerx.io` | API base URL (self-hosted backends) |
| `data-position`      | `bottom-right`           | `bottom-right` \| `bottom-left`     |
| `data-primary-color` | from widget theme        | CSS color for the bubble/accents    |
| `data-greeting`      | from widget theme        | Greeting text shown on open         |
| `data-video-handoff` | `new-tab`                | `embedded` \| `new-tab`             |

### Pin a version & add SRI (recommended for production)

Pin an exact version and add a Subresource Integrity hash so the browser
refuses a tampered bundle. Generate the hash with `pnpm build && pnpm sri`:

```html
<script
	src="https://cdn.jsdelivr.net/npm/@univerx/widget-sdk@0.1.0/dist/univerx-widget.js"
	integrity="sha384-…"
	crossorigin="anonymous"
	data-widget-key="wk_live_xxxxxxxx"
	async
	defer
></script>
```

---

## Quick start — npm (build on the SDK)

```bash
npm install @univerx/widget-sdk
```

```ts
import { WidgetClient } from '@univerx/widget-sdk';

const widget = new WidgetClient({
	widgetKey: 'wk_live_xxxxxxxx',
	position: 'bottom-left',
	primaryColor: '#4F46E5',
	videoHandoff: 'embedded'
});

await widget.init();

widget.on('queue:position', (pos) => console.log('Position in queue:', pos));
widget.on('call:start', () => widget.setBadge(0));
```

Only one instance mounts per page; constructing a second destroys the first.

### `WidgetClient` API

| Member                       | Description                                            |
| ---------------------------- | ------------------------------------------------------ |
| `new WidgetClient(config)`   | Create the client (see config below). Does not render. |
| `init(): Promise<void>`      | Fetch public config and mount the bubble.              |
| `open()` / `close()`         | Show / hide the panel.                                 |
| `on(event, cb)` / `off(...)` | Subscribe / unsubscribe to widget events.              |
| `setBadge(count)`            | Set the unread badge count on the bubble.              |
| `destroy()`                  | Tear down the widget and remove it from the DOM.       |

### Config

```ts
interface WidgetConfig {
	widgetKey: string; // required, `wk_…`
	apiUrl?: string; // default https://api.univerx.io
	position?: 'bottom-right' | 'bottom-left';
	greeting?: string;
	primaryColor?: string; // any CSS color
	locale?: string; // BCP-47, e.g. "de" — falls back to navigator.language, then English
	videoHandoff?: 'embedded' | 'new-tab';
}
```

User config wins, then the server-side widget theme, then SDK defaults.

### Events

Subscribe with `widget.on(name, cb)`; each also dispatches a DOM `CustomEvent`
on `document`.

`open`, `close`, `ready`, `error`,
`widget:open`, `widget:close`, `form:submit`,
`queue:join`, `queue:position`, `queue:leave`,
`call:start`, `call:end`,
`appointment:available`, `appointment:booked`, `appointment:cancelled`, `appointment:rescheduled`

The package also exports the `cobrowsing` and `appointments` namespaces and the
`AppointmentFlow` state machine for advanced integrations — see `dist/types`.

---

## Development

This package builds to a single IIFE bundle (for `<script>`) and an ESM bundle
(for `import`), plus TypeScript declarations.

```bash
pnpm install
pnpm --filter @univerx/widget-sdk dev     # local playground on :5174
pnpm --filter @univerx/widget-sdk build   # → dist/ (iife + esm + types)
pnpm --filter @univerx/widget-sdk test    # vitest
pnpm --filter @univerx/widget-sdk sri      # print SRI hashes for the built bundles
```

Runtime dependencies are `eventsource-parser` (SSE) and `livekit-client`
(video). Everything else is self-contained — no UI framework, no app coupling.

## Contributing

Issues and PRs welcome at the
[public repository](https://github.com/univerx-ai/widget-sdk). By contributing you
agree your contributions are licensed under the same FSL-1.1-Apache-2.0 terms.
