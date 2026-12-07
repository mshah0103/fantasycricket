import { describe, it, expect } from 'vitest';
import { and, eq, isNull } from 'drizzle-orm';
import { gameweek, matchup, season, team } from '@fc/db';
import {
  advancePlayoffs, buildSeasonGameweeks, closeGameweek, generateSchedule, importFixtures, listActivity, playoffBracket,
  publishSchedule, regularSeasonWeeks, reopenGameweek, seasonStandings, SYSTEM,
} from '../src/index';
import { iplFixtures, setup } from './helpers';

async function seasonWithSchedule() {
  const ctx = await setup();
  await importFixtures(ctx.db, ctx.commish, ctx.seasonId, iplFixtures());
  await buildSeasonGameweeks(ctx.db, ctx.commish, ctx.seasonId);
  await generateSchedule(ctx.db, ctx.commish, ctx.seasonId, 9);
  await publishSchedule(ctx.db, ctx.commish, ctx.seasonId);
  const teams = (await ctx.db.select().from(team).orderBy(team.id)).map((t) => t.id);
  const gwId = async (n: number) => (await ctx.db.select().from(gameweek).where(eq(gameweek.number, n)))[0]!.id;
  return { ...ctx, teams, gwId };
}

describe('playoffs', () => {
  it('seeds the top 6 after GW11, then plays quarterfinals, reseeded semifinals and a final', async () => {
    const d = await seasonWithSchedule();
    expect(await regularSeasonWeeks(d.db, d.seasonId)).toBe(11);
    for (let n = 1; n <= 11; n++) await closeGameweek(d.db, SYSTEM, await d.gwId(n));
    // make lower team ids stronger: every regular matchup goes to the lower id
    const regular = await d.db.select().from(matchup).where(isNull(matchup.round));
    for (const m of regular) {
      await d.db.update(matchup).set({ homePoints: 1000 - m.homeTeamId * 10, awayPoints: 1000 - m.awayTeamId * 10 }).where(eq(matchup.id, m.id));
    }
    await advancePlayoffs(d.db, d.seasonId); // GW12 hasn't started, so seeds follow the corrected results
    const t = d.teams;
    expect((await d.db.select().from(season))[0]!.playoffSeeds).toEqual(t.slice(0, 6));
    expect((await seasonStandings(d.db, d.seasonId))[0]!.wins).toBe(11);

    let b = await playoffBracket(d.db, d.seasonId);
    expect(b.rounds[0]!.matchups.map((m) => [m.homeTeamId, m.awayTeamId])).toEqual([[t[2], t[5]], [t[3], t[4]]]);
    expect(b.rounds[1]!.matchups).toHaveLength(0);

    // GW12: no lineups, so 0–0 ties; higher regular-season PF advances (#3 and #4)
    await closeGameweek(d.db, SYSTEM, await d.gwId(12));
    b = await playoffBracket(d.db, d.seasonId);
    expect(b.rounds[0]!.matchups.map((m) => m.winnerTeamId)).toEqual([t[2], t[3]]);
    // reseeded: #1 v the lowest remaining seed (#4), #2 v #3
    expect(b.rounds[1]!.matchups.map((m) => [m.homeTeamId, m.awayTeamId])).toEqual([[t[0], t[3]], [t[1], t[2]]]);

    // reopening GW12 while GW13 hasn't started takes the semifinals down until it closes again
    await reopenGameweek(d.db, d.commish, await d.gwId(12), 'checking');
    expect((await playoffBracket(d.db, d.seasonId)).rounds[1]!.matchups).toHaveLength(0);
    await closeGameweek(d.db, SYSTEM, await d.gwId(12));
    expect((await playoffBracket(d.db, d.seasonId)).rounds[1]!.matchups).toHaveLength(2);

    await closeGameweek(d.db, SYSTEM, await d.gwId(13));
    b = await playoffBracket(d.db, d.seasonId);
    expect(b.rounds[2]!.matchups.map((m) => [m.homeTeamId, m.awayTeamId])).toEqual([[t[0], t[1]]]);
    await closeGameweek(d.db, SYSTEM, await d.gwId(14));
    b = await playoffBracket(d.db, d.seasonId);
    expect(b.champion).toBe(t[0]);
    // playoff results never touch the standings
    expect((await seasonStandings(d.db, d.seasonId)).reduce((n, r) => n + r.wins + r.losses + r.ties, 0)).toBe(11 * 12);
    const kinds = (await listActivity(d.db, d.leagueId)).map((a) => a.kind);
    expect(kinds).toEqual(expect.arrayContaining(['playoff_seeds', 'playoff_round']));
    const playoffs = await d.db.select().from(matchup).where(and(eq(matchup.seasonId, d.seasonId), eq(matchup.round, 'final')));
    expect(playoffs).toHaveLength(1);
    await d.close();
  });

  it('does nothing before the regular season ends', async () => {
    const d = await seasonWithSchedule();
    await closeGameweek(d.db, SYSTEM, await d.gwId(1));
    const r = await advancePlayoffs(d.db, d.seasonId);
    expect(r.seeds).toBeNull();
    expect((await playoffBracket(d.db, d.seasonId)).rounds.every((x) => x.matchups.length === 0)).toBe(true);
    await d.close();
  });
});
