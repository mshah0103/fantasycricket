import { defineProject } from 'vitest/config';

export default defineProject({ test: { name: 'realtime', testTimeout: 30000 } });
