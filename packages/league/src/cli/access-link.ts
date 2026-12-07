import { and, eq } from 'drizzle-orm';
import { member } from '@fc/db';
import { SYSTEM } from '../actor';
import { createAccessLink } from '../credentials';
import { openDb, requireFlag } from './common';

// Usage: league:access-link --league <id> --email <email>
// Prints a one-time invite link (no password yet) or password-reset link for a member. This is how the
// commissioner gets their own first password, or back in after losing it. The Commish tab does the same for others.
const argv = process.argv.slice(2);
const { db, pool } = openDb();
const leagueId = Number(requireFlag(argv, 'league'));
const email = requireFlag(argv, 'email').trim().toLowerCase();
const [m] = await db.select().from(member).where(and(eq(member.leagueId, leagueId), eq(member.email, email)));
if (!m) {
  console.error(`${email} is not a member of league ${leagueId}`);
  process.exit(1);
}
const link = await createAccessLink(db, SYSTEM, leagueId, m.id);
const base = (process.env.BETTER_AUTH_URL ?? 'https://<your-domain>').replace(/\/+$/, '');
console.log(`${link.purpose === 'invite' ? 'Invite' : 'Password reset'} link for ${email} (one use, expires ${link.expiresAt.toISOString()}):`);
console.log(`${base}/link/${link.token}`);
await pool.end();
