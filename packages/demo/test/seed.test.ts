import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { account, fixture, gameweek, lineupEntry, matchup, player, roster, season, trade, user, type Db } from '@fc/db';
import { createTestDb } from '@fc/db/testing';
import { seasonStandings } from '@fc/league';
import { DemoLive, MANAGERS, seedDemo, type SeedResult } from '../src';

const NOW = new Date('2026-12-07T15:00:00Z');
let db: Db;
let close: () => Promise<void>;
let result: SeedResult;

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  result = await seedDemo(db, { passwordHash: '$argon2id$test', now: NOW, winProbRuns: 50 });
}, 600_000);
afterAll(() => close());

describe('seedDemo', () => {
  it('creates every manager with a password and a team', async () => {
    expect(result.logins.map((l) => l.email)).toEqual(MANAGERS.map((m) => m.email));
    expect(await db.select().from(user)).toHaveLength(12);
    expect((await db.select().from(account)).every((a) => a.password === '$argon2id$test')).toBe(true);
  });

  it('uses only invented players with demo ids', async () => {
    const ps = await db.select().from(player);
    expect(ps).toHaveLength(180);
    expect(ps.every((p) => p.sportmonksId!.startsWith('demo-p-'))).toBe(true);
    expect(ps.every((p) => p.position !== null)).toBe(true);
  });

  it('finishes the draft with full rosters inside the budget', async () => {
    const [s] = await db.select().from(season).where(eq(season.id, result.seasonId));
    expect(s!.draftCompletedAt).not.toBeNull();
    const rows = await db.select().from(roster).where(and(eq(roster.seasonId, result.seasonId), isNull(roster.droppedAt)));
    expect(rows).toHaveLength(144);
    const byTeam = new Map<number, number>();
    for (const r of rows) byTeam.set(r.teamId, (byTeam.get(r.teamId) ?? 0) + r.price!);
    for (const spent of byTeam.values()) expect(spent).toBeLessThanOrEqual(200);
    expect(Math.max(...rows.map((r) => r.price!))).toBeGreaterThan(20);
  });

  it('closes GW1–3, settles their matchups, and has GW4 live with one match in progress', async () => {
    const gws = await db.select().from(gameweek).where(eq(gameweek.seasonId, result.seasonId)).orderBy(asc(gameweek.number));
    expect(gws.map((g) => g.state).slice(0, 5)).toEqual(['final', 'final', 'final', 'live', 'upcoming']);
    const settled = await db.select().from(matchup).where(and(eq(matchup.seasonId, result.seasonId), sql`${matchup.settledAt} is not null`));
    expect(settled).toHaveLength(18);
    const standings = await seasonStandings(db, result.seasonId);
    expect(standings.length).toBe(12);
    const [live] = await db.select().from(fixture).where(eq(fixture.sportmonksId, result.liveFixture));
    expect(live!.status).toBe('1st Innings');
    expect(live!.progress).toBeGreaterThan(0);
    const gw5 = gws[4]!;
    expect((await db.select().from(lineupEntry).where(eq(lineupEntry.gameweekId, gw5.id))).length).toBe(144);
    const open = await db.select().from(matchup).where(and(eq(matchup.seasonId, result.seasonId), eq(matchup.gameweekNumber, 4)));
    expect(open.every((m) => m.homeWinProb !== null)).toBe(true);
  });

  it('leaves a trade offer for the commissioner', async () => {
    expect(await db.select().from(trade)).toHaveLength(1);
  });

  it('plays the live match to the end, starts the next, and closes the gameweek', async () => {
    const live = new DemoLive(db, { ballSeconds: 4, breakSeconds: 60, winProbRuns: 20 });
    let t = NOW.getTime();
    // Through the live match: about 250 deliveries at 4 s.
    for (let i = 0; i < 12; i++) {
      t += 100_000;
      await live.tick(new Date(t));
    }
    const [done] = await db.select().from(fixture).where(eq(fixture.sportmonksId, result.liveFixture));
    expect(done!.status).toBe('Finished');
    t += 61_000;
    await live.tick(new Date(t));
    const gw4 = (await db.select().from(gameweek).where(and(eq(gameweek.seasonId, result.seasonId), eq(gameweek.number, 4))))[0]!;
    const inGw = await db.select().from(fixture).where(eq(fixture.gameweekId, gw4.id));
    expect(inGw.filter((f) => f.status !== 'NS' && f.status !== 'Finished')).toHaveLength(1);
    // Play out the rest of GW4.
    for (let i = 0; i < 80; i++) {
      t += 70_000;
      await live.tick(new Date(t));
    }
    const [after] = await db.select().from(gameweek).where(eq(gameweek.id, gw4.id));
    expect(after!.state).toBe('final');
  });
});
