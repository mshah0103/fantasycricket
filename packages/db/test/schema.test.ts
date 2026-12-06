import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createTestDb } from '../src/testing';
import { league, season, member, type Db } from '../src/index';

let db: Db;
let close: () => Promise<void>;
beforeAll(async () => ({ db, close } = await createTestDb()));
afterAll(async () => close());

describe('schema', () => {
  it('applies migrations and enforces one season per league and year', async () => {
    const [l] = await db.insert(league).values({ name: 'Test' }).returning();
    await db.insert(season).values({ leagueId: l!.id, year: 2027 });
    await expect(db.insert(season).values({ leagueId: l!.id, year: 2027 })).rejects.toThrow();
    const rows = await db.select().from(season);
    expect(rows[0]!.fixturesPerGameweek).toBe(5);
  });
  it('requires normalized emails and at most one co-commissioner', async () => {
    const [l] = await db.insert(league).values({ name: 'Other' }).returning();
    await expect(db.insert(member).values({ leagueId: l!.id, email: 'A@x.com' })).rejects.toThrow();
    await db.insert(member).values({ leagueId: l!.id, email: 'a@x.com', role: 'co_commissioner' });
    await expect(
      db.insert(member).values({ leagueId: l!.id, email: 'b@x.com', role: 'co_commissioner' }),
    ).rejects.toThrow();
  });
});
