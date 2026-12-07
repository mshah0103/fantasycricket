import { eq, sql } from 'drizzle-orm';
import { loginThrottle, type Db } from '@fc/db';

/** 10 wrong passwords for one email within 15 minutes locks that email for 15 minutes. */
export const LOCKOUT = { maxFailures: 10, windowMs: 15 * 60 * 1000, lockMs: 15 * 60 * 1000 } as const;

const key = (email: string) => email.trim().toLowerCase().slice(0, 254);

/** When the email's lock ends, or null if it may try now. */
export async function lockedUntil(db: Db, email: string, now = new Date()): Promise<Date | null> {
  const [row] = await db.select().from(loginThrottle).where(eq(loginThrottle.email, key(email)));
  return row?.lockedUntil && row.lockedUntil > now ? row.lockedUntil : null;
}

/** Counts a failed password; returns the lock end if this failure locked the email. */
export async function recordFailure(db: Db, email: string, now = new Date()): Promise<Date | null> {
  const windowFloor = new Date(now.getTime() - LOCKOUT.windowMs);
  const lockEnd = new Date(now.getTime() + LOCKOUT.lockMs);
  // One statement, so concurrent failures can't lose a count.
  const [row] = await db
    .insert(loginThrottle)
    .values({ email: key(email), failures: 1, windowStart: now })
    .onConflictDoUpdate({
      target: loginThrottle.email,
      set: {
        failures: sql`case when ${loginThrottle.windowStart} < ${windowFloor.toISOString()}::timestamptz then 1 else ${loginThrottle.failures} + 1 end`,
        windowStart: sql`case when ${loginThrottle.windowStart} < ${windowFloor.toISOString()}::timestamptz then ${now.toISOString()}::timestamptz else ${loginThrottle.windowStart} end`,
      },
    })
    .returning();
  if (row!.failures >= LOCKOUT.maxFailures) {
    await db.update(loginThrottle).set({ lockedUntil: lockEnd, failures: 0, windowStart: now }).where(eq(loginThrottle.email, key(email)));
    return lockEnd;
  }
  return null;
}

export async function clearFailures(db: Db, email: string): Promise<void> {
  await db.delete(loginThrottle).where(eq(loginThrottle.email, key(email)));
}
