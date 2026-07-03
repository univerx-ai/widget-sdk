import { defineConfig } from 'vitest/config';
import { resolve } from 'path';

// The two bundles have different entry points: the IIFE (script-tag) build
// must include the auto-init side effect from embed-entry.ts, while the ESM
// build stays side-effect free for tree-shaking SDK consumers. IIFE output
// only supports a single entry, so each format is built in its own pass:
// `vite build --mode iife` then `vite build --mode esm` (see package.json).
export default defineConfig(({ mode }) => {
	const esm = mode === 'esm';

	return {
		root: 'dev',
		test: {
			environment: 'jsdom',
			include: ['../src/__tests__/**/*.test.ts']
		},
		build: {
			outDir: resolve(__dirname, 'dist'),
			// The iife pass runs first and clears dist; the esm pass adds to it.
			emptyOutDir: !esm,
			lib: {
				entry: resolve(__dirname, esm ? 'src/index.ts' : 'src/embed-entry.ts'),
				name: 'UniversxWidget',
				formats: esm ? ['es'] : ['iife'],
				fileName: () => (esm ? 'univerx-widget.esm.js' : 'univerx-widget.js')
			},
			target: 'es2020',
			minify: true,
			sourcemap: true,
			rollupOptions: {
				output: {
					codeSplitting: false
				}
			}
		}
	};
});
