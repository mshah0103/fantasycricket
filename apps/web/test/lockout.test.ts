import { describe, it, expect } from 'vitest';
import { createTestDb } from '@fc/db/testing';
import { clearFailures, lockedUntil, LOCKOUT, recordFailure } from '../src/lib/lockout';

const T0 = new Date('2027-01-10T12:00:00Z');
const at = (ms: number) => new Date(T0.getTime() + ms);

describe('login lockout', () => {
  it('locks an email after repeated failures in the window, and the lock expires', async () => {
    const { db, close } = await createTestDb();
    for (let i = 1; i < LOCKOUT.maxFailures; i++) expect(await recordFailure(db, 'A@x.com', at(i * 1000))).toBeNull();
    expect(await lockedUntil(db, 'a@x.com', at(20_000))).toBeNull();
    const end = await recordFailure(db, 'a@x.com', at(30_000));
    expect(end).toEqual(at(30_000 + LOCKOUT.lockMs));
    expect(await lockedUntil(db, 'a@x.com', at(31_000))).toEqual(end);
    expect(await lockedUntil(db, 'a@x.com', at(30_000 + LOCKOUT.lockMs + 1))).toBeNull();
    await close();
  });

  it('old failures fall out of the window, and success clears the count', async () => {
    const { db, close } = await createTestDb();
    for (let i = 0; i < LOCKOUT.maxFailures - 1; i++) await recordFailure(db, 'b@x.com', at(i));
    // Past the window: the count restarts.
    expect(await recordFailure(db, 'b@x.com', at(LOCKOUT.windowMs + 1000))).toBeNull();
    for (let i = 0; i < LOCKOUT.maxFailures - 2; i++) await recordFailure(db, 'b@x.com', at(LOCKOUT.windowMs + 2000));
    await clearFailures(db, 'b@x.com');
    expect(await recordFailure(db, 'b@x.com', at(LOCKOUT.windowMs + 3000))).toBeNull();
    await close();
  });
});
