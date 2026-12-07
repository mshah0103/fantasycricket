import { SYSTEM } from '../actor';
import { createAccessLink, membersWithPassword } from '../credentials';
import { bootstrapLeague } from '../setup';
import { openDb, requireFlag } from './common';

// Usage: league:bootstrap --name "<league name>" --year 2027 --commissioner <email> [--teams 12]
const argv = process.argv.slice(2);
const { db, pool } = openDb();
const result = await bootstrapLeague(db, {
  name: requireFlag(argv, 'name'),
  year: Number(requireFlag(argv, 'year')),
  commissionerEmail: requireFlag(argv, 'commissioner'),
  teamCount: argv.includes('--teams') ? Number(requireFlag(argv, 'teams')) : 12,
});
console.log(result);
// The commissioner's first password comes from a one-time link, like everyone else's.
if (!(await membersWithPassword(db, result.leagueId)).has(result.commissionerMemberId)) {
  const link = await createAccessLink(db, SYSTEM, result.leagueId, result.commissionerMemberId);
  const base = (process.env.BETTER_AUTH_URL ?? 'https://<your-domain>').replace(/\/+$/, '');
  console.log(`\nSet your password here (one use, expires ${link.expiresAt.toISOString()}):\n${base}/link/${link.token}`);
}
await pool.end();
