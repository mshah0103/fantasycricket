import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Real Sportmonks responses used by some tests. Sportmonks' terms forbid redistributing their data,
 * so these files are git-ignored and exported locally from your own archive:
 * `pnpm sm:export-test-fixtures` (needs `data/sportmonks/` from `sm:pull-history`).
 */
export const SM_FIXTURE_FILES = [
  'scores.json',
  'ipl2025-m64-gt-lsg.json',
  'ipl2025-m63-mi-dc.json',
  'ipl2025-m69-pbks-mi.json',
  'ipl2025-m32-dc-rr-superover.json',
  'ipl2025-m44-kkr-pbks-noresult.json',
  'ipl2025-fielding-sample.json',
] as const;

export const SM_FIXTURE_DIR = fileURLToPath(new URL('./fixtures/', import.meta.url));

export const hasSportmonksFixtures = (): boolean =>
  SM_FIXTURE_FILES.every((f) => existsSync(new URL(`./fixtures/${f}`, import.meta.url)));

/** Test files that read the Sportmonks fixtures, relative to the repo root. Skipped when the fixtures are absent. */
export const SM_FIXTURE_TESTS = [
  'packages/sportmonks/test/normalize-bowling.test.ts',
  'packages/sportmonks/test/normalize-batting.test.ts',
  'packages/sportmonks/test/history.test.ts',
  'packages/sportmonks/test/gates.test.ts',
  'packages/sportmonks/test/end-to-end.test.ts',
  'packages/sportmonks/test/players.test.ts',
  'packages/sportmonks/test/replay.test.ts',
  'packages/cricsheet/test/import.test.ts',
  'packages/cricsheet/test/cross-source.test.ts',
  'apps/worker/test/worker.test.ts',
];

let warned = false;
/** Vitest `exclude` for a project: its fixture-dependent test files when the fixtures are absent. */
export function smFixtureExclude(projectDir: string, defaults: string[]): string[] {
  if (hasSportmonksFixtures()) return defaults;
  const prefix = projectDir.replace(/\/$/, '') + '/';
  const mine = SM_FIXTURE_TESTS.filter((f) => f.startsWith(prefix)).map((f) => f.slice(prefix.length));
  if (!warned) {
    warned = true;
    console.warn(
      'Sportmonks test fixtures not found, so the tests that read them are skipped. ' +
        'Export them from your own archive with `pnpm sm:export-test-fixtures` (packages/sportmonks/test/fixtures/README.md).',
    );
  }
  return [...defaults, ...mine];
}
