import { eq } from 'drizzle-orm';
import { user, type Db } from '@fc/db';
import { isAllowedEmail } from '@fc/league';

/**
 * Better Auth database hooks that keep the app invite-only (spec §2 goal 1): no user row and no session
 * is created unless the email belongs to a league member.
 */
export function allowlistHooks(db: Db) {
  return {
    user: {
      create: {
        before: async (u: { email: string }) => ((await isAllowedEmail(db, u.email)) ? undefined : false),
      },
    },
    session: {
      create: {
        before: async (s: { userId: string }) => {
          const [u] = await db.select({ email: user.email }).from(user).where(eq(user.id, s.userId));
          return u && (await isAllowedEmail(db, u.email)) ? undefined : false;
        },
      },
    },
  };
}
