import { configDefaults, defineProject } from 'vitest/config';
import { smFixtureExclude } from '../../packages/sportmonks/test/smFixtures';

export default defineProject({ test: { name: 'worker', testTimeout: 30000, exclude: smFixtureExclude('apps/worker', configDefaults.exclude) } });
