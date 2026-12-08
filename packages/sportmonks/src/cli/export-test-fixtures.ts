import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createFileArchive } from '../archive.js';
import { findRepoRoot, loadConfig } from '../config.js';
import { paths } from '../endpoints.js';
import { latestEntryForPath } from '../pull.js';

/** Exports the git-ignored test fixtures (packages/sportmonks/test/fixtures/README.md) from the local raw archive. */
const FIXTURES: [string, string][] = [
  ['65607', 'ipl2025-m64-gt-lsg'],
  ['65608', 'ipl2025-m63-mi-dc'],
  ['65603', 'ipl2025-m69-pbks-mi'],
  ['65574', 'ipl2025-m32-dc-rr-superover'],
  ['65586', 'ipl2025-m44-kkr-pbks-noresult'],
  ['65571', 'ipl2025-fielding-sample'],
];

const archive = createFileArchive(loadConfig().dataDir);
const dir = join(findRepoRoot(), 'packages/sportmonks/test/fixtures');
await mkdir(dir, { recursive: true });
const missing: string[] = [];
for (const [path, name] of [[paths.scores, 'scores'] as [string, string], ...FIXTURES.map(([id, n]) => [paths.fixture(id), n] as [string, string])]) {
  const entry = await latestEntryForPath(archive, path);
  if (!entry) {
    missing.push(path);
    continue;
  }
  const out = join(dir, `${name}.json`);
  await writeFile(out, JSON.stringify(await archive.readBody(entry), null, 2) + '\n');
  console.log(`wrote ${out}`);
}
if (missing.length) {
  console.error(`No successful archived response for ${missing.join(', ')}; run sm:pull-history (and pull /scores) first`);
  process.exitCode = 1;
}
