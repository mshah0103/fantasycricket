import { createDb } from '@fc/db';
import { createClient, createFileArchive, loadConfig } from '@fc/sportmonks';
import { Worker } from './worker';

// The live-season worker (spec §11). Env: DATABASE_URL, SPORTMONKS_API_TOKEN, FC_DATA_DIR (raw archive, default data/).
const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set');
  process.exit(1);
}
if (!process.env.SPORTMONKS_API_TOKEN) {
  console.log('[worker] SPORTMONKS_API_TOKEN is not set; nothing to do. Set it in .env and restart the worker.');
  process.exit(0);
}
const CYCLE_MS = Number(process.env.FC_WORKER_CYCLE_MS ?? 30_000);
const { db, pool } = createDb(url);
const { token, dataDir } = loadConfig();
const client = createClient({ token, archive: createFileArchive(dataDir) });
const worker = new Worker({ db, client });

let stopping = false;
let wake: (() => void) | null = null;
for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    stopping = true;
    wake?.();
  });
}

console.log(`[worker] started; cycle every ${CYCLE_MS / 1000}s, raw archive in ${dataDir}`);
while (!stopping) {
  const started = Date.now();
  try {
    await worker.cycle();
  } catch (e) {
    // Never let one bad cycle kill the worker: the next cycle re-pulls from source.
    console.error('[worker] cycle failed:', e instanceof Error ? e.message : e);
  }
  const wait = Math.max(1000, CYCLE_MS - (Date.now() - started));
  await new Promise<void>((r) => {
    wake = r;
    setTimeout(r, wait);
  });
}
await pool.end();
console.log('[worker] stopped');
