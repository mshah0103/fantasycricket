import { configDefaults, defineProject } from 'vitest/config';
import { smFixtureExclude } from '../sportmonks/test/smFixtures';

export default defineProject({ test: { name: '@fc/cricsheet', exclude: smFixtureExclude('packages/cricsheet', configDefaults.exclude) } });
