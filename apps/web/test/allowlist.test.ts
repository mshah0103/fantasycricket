import { describe, it, expect } from 'vitest';
import { createTestDb } from '@fc/db/testing';
import { user } from '@fc/db';
import { bootstrapLeague } from '@fc/league';
import { allowlistHooks } from '../src/lib/allowlist';

describe('allowlist hooks', () => {
  it('refuse users and sessions for emails that are not league members', async () => {
    const { db, close } = await createTestDb();
    await bootstrapLeague(db, { name: 'L', year: 2027, commissionerEmail: 'boss@example.com' });
    const hooks = allowlistHooks(db);
    expect(await hooks.user.create.before({ email: 'Boss@Example.com' })).toBeUndefined();
    expect(await hooks.user.create.before({ email: 'stranger@example.com' })).toBe(false);

    await db.insert(user).values([
      { id: 'u-boss', name: 'Boss', email: 'boss@example.com' },
      { id: 'u-old', name: 'Old', email: 'removed@example.com' }, // a user whose membership was removed
    ]);
    expect(await hooks.session.create.before({ userId: 'u-boss' })).toBeUndefined();
    expect(await hooks.session.create.before({ userId: 'u-old' })).toBe(false);
    expect(await hooks.session.create.before({ userId: 'missing' })).toBe(false);
    await close();
  });
});
