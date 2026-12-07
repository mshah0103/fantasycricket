import { defineProject } from 'vitest/config';

export default defineProject({ test: { name: '@fc/db', testTimeout: 30000, hookTimeout: 30000 } });
