import { SYSTEM } from '../actor';
import { inviteMember } from '../setup';
import { openDb, requireFlag } from './common';

// Usage: league:invite --league <id> --email <email>   (the web app's commissioner page does the same)
const argv = process.argv.slice(2);
const { db, pool } = openDb();
const m = await inviteMember(db, SYSTEM, Number(requireFlag(argv, 'league')), requireFlag(argv, 'email'));
console.log(`invited ${m.email} (member ${m.id})`);
await pool.end();
