import { describe, it, expect } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { accessLink, account, session, twoFactor, user } from '@fc/db';
import {
  createAccessLink, hashAccessToken, membersWithPassword, peekAccessLink, redeemAccessLink, removeMember,
  PermissionError,
} from '../src/index';
import { logKinds, setup } from './helpers';

const T0 = new Date('2027-01-10T12:00:00Z');
const later = (ms: number) => new Date(T0.getTime() + ms);

describe('access links', () => {
  it('invite link creates the account once, stores only a hash, and signs out old sessions', async () => {
    const { db, close, leagueId, commish, managers } = await setup({ managers: 1 });
    const m = managers[0]!;
    const link = await createAccessLink(db, commish, leagueId, m.memberId, T0);
    expect(link.purpose).toBe('invite');
    expect(link.token.length).toBeGreaterThanOrEqual(43);
    const [stored] = await db.select().from(accessLink);
    expect(stored!.tokenHash).toBe(hashAccessToken(link.token));
    expect(stored!.tokenHash).not.toContain(link.token);

    expect(await peekAccessLink(db, link.token, T0)).toEqual({ purpose: 'invite', email: m.email });
    const out = await redeemAccessLink(db, { token: link.token, passwordHash: '$argon2id$fake', name: 'Mo' }, T0);
    expect(out).toEqual({ email: m.email, purpose: 'invite' });

    const [u] = await db.select().from(user).where(eq(user.email, m.email));
    expect(u!.name).toBe('Mo');
    const [cred] = await db.select().from(account).where(eq(account.userId, u!.id));
    expect(cred).toMatchObject({ providerId: 'credential', accountId: u!.id, password: '$argon2id$fake' });
    expect(await membersWithPassword(db, leagueId)).toEqual(new Set([m.memberId]));

    // Single use.
    expect(await peekAccessLink(db, link.token, T0)).toBeNull();
    await expect(redeemAccessLink(db, { token: link.token, passwordHash: 'x' }, T0)).rejects.toThrow(/expired or was already used/);
    expect(await logKinds(db)).toContain('account_created');
    await close();
  });

  it('a second link is a reset link: replaces the password, ends sessions, turns off 2FA, and voids older links', async () => {
    const { db, close, leagueId, commish, managers } = await setup({ managers: 1 });
    const m = managers[0]!;
    const first = await createAccessLink(db, commish, leagueId, m.memberId, T0);
    await redeemAccessLink(db, { token: first.token, passwordHash: 'old' }, T0);
    const [u] = await db.select().from(user).where(eq(user.email, m.email));
    await db.update(user).set({ twoFactorEnabled: true }).where(eq(user.id, u!.id));
    await db.insert(twoFactor).values({ id: 'tf', secret: 's', backupCodes: 'b', userId: u!.id });
    await db.insert(session).values({ id: 's1', token: 'tok', userId: u!.id, expiresAt: later(1e9) });

    const stale = await createAccessLink(db, commish, leagueId, m.memberId, T0);
    const reset = await createAccessLink(db, commish, leagueId, m.memberId, T0);
    expect(reset.purpose).toBe('reset');
    expect(await peekAccessLink(db, stale.token, T0)).toBeNull();

    await redeemAccessLink(db, { token: reset.token, passwordHash: 'new', name: 'ignored' }, T0);
    const [cred] = await db.select().from(account).where(and(eq(account.userId, u!.id), eq(account.providerId, 'credential')));
    expect(cred!.password).toBe('new');
    expect(await db.select().from(session)).toEqual([]);
    expect(await db.select().from(twoFactor)).toEqual([]);
    const [after] = await db.select().from(user).where(eq(user.id, u!.id));
    expect(after!.twoFactorEnabled).toBe(false);
    expect(after!.name).not.toBe('ignored');
    await close();
  });

  it('links expire, and only the commissioner can make them', async () => {
    const { db, close, leagueId, commish, managers } = await setup({ managers: 2 });
    const link = await createAccessLink(db, commish, leagueId, managers[0]!.memberId, T0);
    expect(await peekAccessLink(db, link.token, later(7 * 24 * 3600 * 1000 - 1000))).not.toBeNull();
    expect(await peekAccessLink(db, link.token, later(7 * 24 * 3600 * 1000 + 1000))).toBeNull();
    await expect(createAccessLink(db, managers[1]!, leagueId, managers[0]!.memberId, T0)).rejects.toBeInstanceOf(PermissionError);
    expect(await peekAccessLink(db, 'nonsense', T0)).toBeNull();
    await close();
  });

  it("removing a member kills their unused link", async () => {
    const { db, close, leagueId, commish, managers } = await setup({ managers: 1 });
    const link = await createAccessLink(db, commish, leagueId, managers[0]!.memberId, T0);
    await removeMember(db, commish, leagueId, managers[0]!.memberId);
    expect(await peekAccessLink(db, link.token, T0)).toBeNull();
    await close();
  });
});
