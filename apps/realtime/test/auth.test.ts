import { describe, it, expect } from 'vitest';
import { createTestDb } from '@fc/db/testing';
import { session, user } from '@fc/db';
import { bootstrapLeague } from '@fc/league';
import { actorFromCookie, sessionTokenFromCookie } from '../src/auth';
import { CommandSchema } from '../src/room';

describe('realtime auth', () => {
  it('reads the Better Auth session cookie (dev and secure names)', () => {
    expect(sessionTokenFromCookie('a=1; better-auth.session_token=abc.sig%3D; b=2')).toBe('abc');
    expect(sessionTokenFromCookie('__Secure-better-auth.session_token=xyz.s')).toBe('xyz');
    expect(sessionTokenFromCookie('other=1')).toBeNull();
    expect(sessionTokenFromCookie(undefined)).toBeNull();
  });

  it('maps a live session to the member, and refuses expired sessions and non-members', async () => {
    const { db, close } = await createTestDb();
    await bootstrapLeague(db, { name: 'L', year: 2027, commissionerEmail: 'boss@example.com' });
    await db.insert(user).values([{ id: 'u1', name: 'Boss', email: 'boss@example.com' }, { id: 'u2', name: 'X', email: 'x@example.com' }]);
    const future = new Date(Date.now() + 3600e3);
    await db.insert(session).values([
      { id: 's1', token: 'good', userId: 'u1', expiresAt: future },
      { id: 's2', token: 'old', userId: 'u1', expiresAt: new Date(Date.now() - 1000) },
      { id: 's3', token: 'stranger', userId: 'u2', expiresAt: future },
    ]);
    expect(await actorFromCookie(db, 'better-auth.session_token=good.sig')).toMatchObject({ email: 'boss@example.com', role: 'commissioner' });
    expect(await actorFromCookie(db, 'better-auth.session_token=old.sig')).toBeNull();
    expect(await actorFromCookie(db, 'better-auth.session_token=stranger.sig')).toBeNull();
    expect(await actorFromCookie(db, 'better-auth.session_token=nope.sig')).toBeNull();
    await close();
  });

  it('validates commands', () => {
    expect(CommandSchema.safeParse({ type: 'bid', amount: 5 }).success).toBe(true);
    expect(CommandSchema.safeParse({ type: 'bid', amount: 5.5 }).success).toBe(false);
    expect(CommandSchema.safeParse({ type: 'drop_table' }).success).toBe(false);
  });
});
