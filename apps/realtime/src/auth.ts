import { and, eq, gt } from 'drizzle-orm';
import { session, user, type Db } from '@fc/db';
import { actorForEmail, type MemberActor } from '@fc/league';

const COOKIE_NAMES = ['__Secure-better-auth.session_token', 'better-auth.session_token'];

/** The Better Auth session token from a Cookie header (`<token>.<signature>`, URL-encoded). */
export function sessionTokenFromCookie(header: string | undefined): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const name = part.slice(0, i).trim();
    if (!COOKIE_NAMES.includes(name)) continue;
    const value = decodeURIComponent(part.slice(i + 1).trim());
    const token = value.split('.')[0];
    if (token) return token;
  }
  return null;
}

/**
 * Shares the web app's sessions (spec §17): the token is looked up in Better Auth's `session` table, and
 * membership is checked exactly as the web app does, so an uninvited or removed member is refused.
 */
export async function actorFromCookie(db: Db, cookie: string | undefined, now = new Date()): Promise<MemberActor | null> {
  const token = sessionTokenFromCookie(cookie);
  if (!token) return null;
  const [row] = await db
    .select({ email: user.email })
    .from(session)
    .innerJoin(user, eq(user.id, session.userId))
    .where(and(eq(session.token, token), gt(session.expiresAt, now)));
  return row ? actorForEmail(db, row.email) : null;
}
