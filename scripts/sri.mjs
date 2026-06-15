// Prints Subresource Integrity (SRI) hashes for the built CDN bundles.
// Run after `pnpm build`. Embedders paste the sha384 value into the
// `integrity="…"` attribute of their <script> tag so the browser refuses
// to execute a tampered bundle.
//
//   pnpm build && pnpm sri
//
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const dist = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const files = ['univerx-widget.js', 'univerx-widget.esm.js'];

for (const file of files) {
	let buf;
	try {
		buf = readFileSync(join(dist, file));
	} catch {
		console.error(`! ${file} not found — run \`pnpm build\` first`);
		process.exitCode = 1;
		continue;
	}
	const digest = createHash('sha384').update(buf).digest('base64');
	console.log(`${file}\n  integrity="sha384-${digest}"`);
}
