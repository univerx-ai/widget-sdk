/**
 * Entry point for the IIFE (script-tag) bundle.
 *
 * Exposes the full SDK surface on the `UniversxWidget` global and installs
 * the auto-initializer that reads `data-*` attributes off the script tag.
 * The ESM bundle uses `index.ts` directly and stays side-effect free.
 */
export * from './index';

import { installAutoInit } from './embed';

installAutoInit();
