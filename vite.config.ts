import { defineConfig } from 'vitest/config';
import { resolve } from 'path';

export default defineConfig({
	root: 'dev',
	test: {
		environment: 'jsdom',
		include: ['../src/__tests__/**/*.test.ts']
	},
	build: {
		outDir: resolve(__dirname, 'dist'),
		emptyOutDir: true,
		lib: {
			entry: resolve(__dirname, 'src/index.ts'),
			name: 'UniversxWidget',
			formats: ['iife', 'es'],
			fileName: (format) => {
				if (format === 'iife') return 'univerx-widget.js';
				return 'univerx-widget.esm.js';
			}
		},
		target: 'es2020',
		minify: 'esbuild',
		sourcemap: true,
		rollupOptions: {
			output: {
				codeSplitting: false
			}
		}
	}
});
