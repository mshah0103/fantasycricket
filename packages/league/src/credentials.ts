import { createHash, randomBytes } from 'node:crypto';
import { and, eq, gt, inArray, isNull } from 'drizzle-orm';
import { accessLink, account, member, session, twoFactor, user, type Db } from '@fc/db';
import { LeagueError, requireCommissioner, type Actor } from './actor';
import { logActivity } from './activity';
import { inTx } from './tx';

export type AccessLinkPurpose = 'invite' | 'reset';

/** How long a link works. An invite has to survive a few days in a group chat; a reset is short-lived. */
export const ACCESS_LINK_TTL_MS: Record<AccessLinkPurpose, number> = {
  invite: 7 * 24 * 60 * 60 * 1000,
  reset: 24 * 60 * 60 * 1000,
};

/** Better Auth's provider id for email + password accounts. */
const CREDENTIAL = 'credential';

/** Tokens are 256 random bits; only their SHA-256 is stored, so a database leak does not leak live links. */
export function hashAccessToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

function newToken(): string {
  return randomBytes(32).toString('base64url');
}

function newUserId(): string {
  return randomBytes(24).toString('base64url');
}

async function credentialUserIds(db: Db, emails: string[]): Promise<Map<string, string>> {
  if (emails.length === 0) return new Map();
  const rows = await db
    .select({ email: user.email, userId: user.id })
    .from(user)
    .innerJoin(account, and(eq(account.userId, user.id), eq(account.providerId, CREDENTIAL)))
    .where(inArray(user.email, emails));
  return new Map(rows.map((r) => [r.email, r.userId]));
}

/** Which members of a league have set a password (for the commissioner page). */
export async function membersWithPassword(db: Db, leagueId: number): Promise<Set<number>> {
  const ms = await db.select({ id: member.id, email: member.email }).from(member).where(eq(member.leagueId, leagueId));
  const withPw = await credentialUserIds(db, ms.map((m) => m.email));
  return new Set(ms.filter((m) => withPw.has(m.email)).map((m) => m.id));
}

/**
 * Creates a one-time sign-in link for a member: an `invite` link if they have no password yet, a `reset`
 * link otherwise. Any earlier unused link for the member stops working. Returns the raw token, which is
 * shown once and never stored.
 */
export async function createAccessLink(db: Db, actor: Actor, leagueId: number, memberId: number, now = new Date()) {
  requireCommissioner(actor, leagueId);
  return inTx(db, async (tx) => {
    const [m] = await tx.select().from(member).where(and(eq(member.id, memberId), eq(member.leagueId, leagueId)));
    if (!m) throw new LeagueError(`No member ${memberId} in this league`);
    const purpose: AccessLinkPurpose = (await credentialUserIds(tx, [m.email])).has(m.email) ? 'reset' : 'invite';
    await tx.delete(accessLink).where(and(eq(accessLink.memberId, m.id), isNull(accessLink.usedAt)));
    const token = newToken();
    const expiresAt = new Date(now.getTime() + ACCESS_LINK_TTL_MS[purpose]);
    await tx.insert(accessLink).values({
      memberId: m.id,
      purpose,
      tokenHash: hashAccessToken(token),
      expiresAt: expiresAt.toISOString(),
      createdAt: now.toISOString(),
    });
    await logActivity(
      tx,
      leagueId,
      actor,
      purpose === 'invite' ? 'invite_link_created' : 'password_reset_link_created',
      purpose === 'invite' ? `Created an invite link for ${m.email}` : `Created a password reset link for ${m.email}`,
      { memberId: m.id, email: m.email },
    );
    return { token, purpose, email: m.email, expiresAt };
  });
}

async function liveLink(db: Db, token: string, now: Date) {
  if (!token || token.length > 128) return null;
  const [row] = await db
    .select({ id: accessLink.id, purpose: accessLink.purpose, memberId: member.id, leagueId: member.leagueId, email: member.email })
    .from(accessLink)
    .innerJoin(member, eq(member.id, accessLink.memberId))
    .where(and(eq(accessLink.tokenHash, hashAccessToken(token)), isNull(accessLink.usedAt), gt(accessLink.expiresAt, now.toISOString())));
  return row ?? null;
}

/** What a link is for, without using it up, or null if it is unknown, used or expired. */
export async function peekAccessLink(db: Db, token: string, now = new Date()) {
  const row = await liveLink(db, token, now);
  return row ? { purpose: row.purpose, email: row.email } : null;
}

export interface RedeemInput {
  token: string;
  /** Already hashed by the caller (Argon2id in the web app). */
  passwordHash: string;
  /** Display name for a new account; ignored when the account exists. */
  name?: string;
}

/**
 * Uses a link once: creates the member's account (invite) or replaces their password (reset), signs them
 * out everywhere, and on a reset also turns off two-factor, since a lost authenticator is one reason to
 * ask for a reset. Returns the email to sign in with, or throws if the link is not usable.
 */
export async function redeemAccessLink(db: Db, input: RedeemInput, now = new Date()) {
  return inTx(db, async (tx) => {
    const link = await liveLink(tx, input.token, now);
    if (!link) throw new LeagueError('This link has expired or was already used. Ask the commissioner for a new one.');
    // Claim the link first; a concurrent redeem of the same token finds nothing to update.
    const claimed = await tx
      .update(accessLink)
      .set({ usedAt: now.toISOString() })
      .where(and(eq(accessLink.id, link.id), isNull(accessLink.usedAt)))
      .returning({ id: accessLink.id });
    if (claimed.length === 0) throw new LeagueError('This link was already used.');

    let [u] = await tx.select().from(user).where(eq(user.email, link.email));
    if (!u) {
      const name = (input.name ?? '').trim().slice(0, 60) || link.email.split('@')[0]!;
      [u] = await tx.insert(user).values({ id: newUserId(), name, email: link.email, emailVerified: true }).returning();
    } else if (input.name?.trim() && link.purpose === 'invite') {
      await tx.update(user).set({ name: input.name.trim().slice(0, 60), updatedAt: now }).where(eq(user.id, u.id));
    }
    const userId = u!.id;

    const [cred] = await tx
      .select({ id: account.id })
      .from(account)
      .where(and(eq(account.userId, userId), eq(account.providerId, CREDENTIAL)));
    if (cred) {
      await tx.update(account).set({ password: input.passwordHash, updatedAt: now }).where(eq(account.id, cred.id));
    } else {
      await tx.insert(account).values({
        id: newUserId(),
        accountId: userId,
        providerId: CREDENTIAL,
        userId,
        password: input.passwordHash,
      });
    }

    await tx.delete(session).where(eq(session.userId, userId));
    if (link.purpose === 'reset') {
      await tx.delete(twoFactor).where(eq(twoFactor.userId, userId));
      await tx.update(user).set({ twoFactorEnabled: false, updatedAt: now }).where(eq(user.id, userId));
    }
    await logActivity(
      tx,
      link.leagueId,
      { kind: 'member', memberId: link.memberId, leagueId: link.leagueId, email: link.email, role: 'manager' },
      link.purpose === 'invite' ? 'account_created' : 'password_reset',
      link.purpose === 'invite' ? `${link.email} set up their account` : `${link.email} reset their password`,
      { memberId: link.memberId },
    );
    return { email: link.email, purpose: link.purpose };
  });
}
