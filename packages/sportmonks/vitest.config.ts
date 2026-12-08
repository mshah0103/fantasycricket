import { configDefaults, defineProject } from 'vitest/config';
import { smFixtureExclude } from './test/smFixtures';

export default defineProject({ test: { name: '@fc/sportmonks', exclude: smFixtureExclude('packages/sportmonks', configDefaults.exclude) } });
