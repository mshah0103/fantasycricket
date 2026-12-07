import { defineProject } from 'vitest/config';

// The seed test builds a whole league in in-process Postgres (PGlite).
export default defineProject({ test: { name: '@fc/demo', testTimeout: 180000, hookTimeout: 60000 } });
