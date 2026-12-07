import { defineProject } from 'vitest/config';

// Each test file starts in-process Postgres (PGlite) databases, which is slow on a loaded machine.
export default defineProject({ test: { name: '@fc/league', testTimeout: 30000, hookTimeout: 30000 } });
