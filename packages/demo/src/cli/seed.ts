import pg from 'pg';
import { hash } from '@node-rs/argon2';
import { createDb } from '@fc/db';
import { migrate } from '@fc/db/migrate';
import { seedDemo } from '../seed';

// Wipes the database at DATABASE_URL and builds the demo league in it. Refuses to run without FC_DEMO=1, so it can
// never be pointed at the real league by accident. Run by docker-compose.demo.yml.
const url = process.env.DATABASE_URL;
if (process.env.FC_DEMO !== '1') {
  console.error('Refusing to run: this wipes the database. Set FC_DEMO=1 (docker-compose.demo.yml does) to build the demo.');
  process.exit(1);
}
if (!url) {
  console.error('DATABASE_URL is not set');
  process.exit(1);
}
const password = process.env.DEMO_PASSWORD || 'cricket-demo-password';
const appUrl = (process.env.DEMO_URL || 'http://localhost:3000').replace(/\/+$/, '');

const admin = new pg.Client({ connectionString: url });
await admin.connect();
await admin.query('drop schema if exists drizzle cascade; drop schema if exists public cascade; create schema public;');
await admin.end();
await migrate(url);

const { db, pool } = createDb(url);
const started = Date.now();
const result = await seedDemo(db, {
  // Same Argon2id parameters as the web app (apps/web/src/lib/password.ts).
  passwordHash: await hash(password, { algorithm: 2, memoryCost: 65536, timeCost: 3, parallelism: 1 }),
  ballSeconds: Number(process.env.DEMO_BALL_SECONDS || 4),
  log: (m) => console.log(`[demo] ${m}`),
});
await pool.end();

const rows = result.logins.map((l) => `  ${l.email.padEnd(22)} ${l.team.padEnd(24)} ${l.role === 'commissioner' ? 'commissioner' : ''}`);
console.log(`
==================================================================
 Fantasy cricket demo is ready (built in ${((Date.now() - started) / 1000).toFixed(0)}s)

 Open ${appUrl} and sign in with any of these.
 Password for every account: ${password}

${rows.join('\n')}

 GW4 is live: a match is being played ball by ball right now.
 Everything is invented: players, franchises, managers and scores.
==================================================================
`);
