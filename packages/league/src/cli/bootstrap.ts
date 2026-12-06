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
await pool.end();
