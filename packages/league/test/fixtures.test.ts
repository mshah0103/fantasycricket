import { describe, it, expect } from 'vitest';
import { eq } from 'drizzle-orm';
import { fixture, gameweek } from '@fc/db';
import {
  buildSeasonGameweeks, getSeasonSchedule, importFixtures, LeagueError, listActivity, PermissionError,
  reassignFixture, SYSTEM,
} from '../src/index';
import { iplFixtures, setup } from './helpers';

async function seeded() {
  const ctx = await setup({ managers: 1 });
  await importFixtures(ctx.db, SYSTEM, ctx.seasonId, iplFixtures());
  await buildSeasonGameweeks(ctx.db, ctx.commish, ctx.seasonId);
  return ctx;
}

const gwOf = async (db: Awaited<ReturnType<typeof setup>>['db'], smId: string) => {
  const [f] = await db.select().from(fixture).where(eq(fixture.sportmonksId, smId));
  if (!f?.gameweekId) return null;
  return (await db.select().from(gameweek).where(eq(gameweek.id, f.gameweekId)))[0]!.number;
};

describe('importFixtures + buildSeasonGameweeks', () => {
  it('builds 14 gameweeks of 5 and leaves playoffs unassigned', async () => {
    const { db, close, seasonId } = await seeded();
    const { weeks, unassignedFixtures } = await getSeasonSchedule(db, seasonId);
    expect(weeks).toHaveLength(14);
    expect(weeks.every((w) => w.fixtures.length === 5)).toBe(true);
    expect(unassignedFixtures.map((f) => f.round)).toEqual(['Qualifier 1', 'Eliminator', 'Qualifier 2', 'Final']);
    expect(weeks[13]!.gameweek!.windowEnd).toBe('2027-04-23 18:29:00+00');
    await close();
  });

  it('is idempotent', async () => {
    const { db, close, seasonId } = await seeded();
    const r = await importFixtures(db, SYSTEM, seasonId, iplFixtures());
    expect(r).toEqual({ added: 0, updated: 0, unchanged: 74, moved: [] });
    await close();
  });

  it('moves a rescheduled fixture into the window containing its new start, and logs it', async () => {
    const { db, close, seasonId, leagueId } = await seeded();
    const fx = iplFixtures();
    fx[2] = { ...fx[2]!, startingAt: '2027-03-28T14:00:00.000Z' }; // match 3: GW1 → day 9 (GW4: matches 16–20)
    const r = await importFixtures(db, SYSTEM, seasonId, fx);
    expect(r.moved).toEqual([{ sportmonksId: '70003', from: 1, to: 4 }]);
    expect(await gwOf(db, '70003')).toBe(4);
    expect((await listActivity(db, leagueId)).map((a) => a.kind).slice(0, 2)).toEqual(['fixtures_imported', 'fixture_moved']);
    await close();
  });

  it('drops a fixture moved past the last window, and leaves live gameweeks alone', async () => {
    const { db, close, seasonId } = await seeded();
    const fx = iplFixtures();
    fx[69] = { ...fx[69]!, startingAt: '2027-05-20T14:00:00.000Z' };
    await importFixtures(db, SYSTEM, seasonId, fx);
    expect(await gwOf(db, '70070')).toBeNull();

    await db.update(gameweek).set({ state: 'live' }).where(eq(gameweek.number, 2));
    fx[6] = { ...fx[6]!, startingAt: '2027-04-10T10:00:00.000Z' }; // match 7 (GW2, live)
    const r = await importFixtures(db, SYSTEM, seasonId, fx);
    expect(r.moved).toEqual([]);
    expect(await gwOf(db, '70007')).toBe(2);
    await close();
  });

  it('adds a new league fixture to the window containing its start', async () => {
    const { db, close, seasonId } = await seeded();
    const fx = iplFixtures();
    fx.push({ ...fx[0]!, sportmonksId: '79999', matchNumber: 71, round: 'Replay', startingAt: '2027-04-05T10:00:00.000Z' });
    await importFixtures(db, SYSTEM, seasonId, fx);
    expect(await gwOf(db, '79999')).toBe(7); // day 16 holds matches 33–34 → GW7 (31–35)
    await close();
  });

  it('respects a commissioner override on re-import, and refuses to rebuild once a gameweek is live', async () => {
    const { db, close, seasonId, commish, managers } = await seeded();
    const [f] = await db.select().from(fixture).where(eq(fixture.sportmonksId, '70001'));
    await reassignFixture(db, commish, f!.id, 3);
    await expect(reassignFixture(db, managers[0]!, f!.id, 2)).rejects.toThrow(PermissionError);
    const fx = iplFixtures();
    fx[0] = { ...fx[0]!, startingAt: '2027-04-01T10:00:00.000Z' };
    await importFixtures(db, SYSTEM, seasonId, fx);
    expect(await gwOf(db, '70001')).toBe(3);

    await db.update(gameweek).set({ state: 'live' }).where(eq(gameweek.number, 1));
    await expect(reassignFixture(db, commish, f!.id, 1)).rejects.toThrow(/GW1 is already live/);
    await expect(buildSeasonGameweeks(db, commish, seasonId)).rejects.toThrow(LeagueError);
    await close();
  });

  it('only the commissioner or the system imports fixtures', async () => {
    const { db, close, seasonId, managers } = await setup({ managers: 1 });
    await expect(importFixtures(db, managers[0]!, seasonId, iplFixtures())).rejects.toThrow(PermissionError);
    await close();
  });
});
