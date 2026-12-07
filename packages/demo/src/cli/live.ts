import { createDb } from '@fc/db';
import { DemoLive } from '../live';

// The demo's stand-in for the worker: plays the current gameweek's matches ball by ball. FC_DEMO=1 only.
const url = process.env.DATABASE_URL;
if (process.env.FC_DEMO !== '1' || !url) {
  console.error('Set FC_DEMO=1 and DATABASE_URL to run the demo live simulation.');
  process.exit(1);
}
const ballSeconds = Number(process.env.DEMO_BALL_SECONDS || 4);
const { db, pool } = createDb(url);
const live = new DemoLive(db, {
  ballSeconds,
  breakSeconds: Number(process.env.DEMO_BREAK_SECONDS || 90),
  log: (m) => console.log(`[demo-live] ${m}`),
});

let stopping = false;
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => (stopping = true));
console.log(`[demo-live] started: one delivery every ${ballSeconds}s. Open ${process.env.DEMO_URL || 'http://localhost:3000'} (logins are printed above by the seed step).`);
while (!stopping) {
  try {
    await live.tick();
  } catch (e) {
    console.error('[demo-live] tick failed:', e instanceof Error ? e.message : e);
  }
  await new Promise((r) => setTimeout(r, ballSeconds * 1000));
}
await pool.end();
