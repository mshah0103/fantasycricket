import { describe, it, expect } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { fixture, gameweek, lineupEntry, matchup, player, playerMatch, roster, seasonPlayer, team } from '@fc/db';
import { FINISHED_STATUSES, LIVE_STATUSES, PRE_STATUSES } from '@fc/sportmonks';
import { fixtureGroup } from '@fc/rules';
import {
  activeGameweeks, applyFixturePoll, assignTeam, buildSeasonGameweeks, closeGameweek, ensureAllLineups, gameweekTeamScores,
  generateSchedule, getLineup, importFixtures, LeagueError, listActivity, moveLineupPlayer, PermissionError, publishSchedule,
  refreshWinProbabilities, reopenGameweek, seasonStandings, SYSTEM, type FixturePoll, gameweekScoreboard, matchupDetail,
  gameweekProjections,
} from '../src/index';
import { setup } from './helpers';

// Two gameweeks of five fixtures among franchises 1–4; one fixture a day at 14:00 UTC from 2027-03-20.
const PAIRS: [string, string][] = [['1', '2'], ['3', '4'], ['1', '3'], ['2', '4'], ['1', '4']];
const day = (i: number) => new Date(Date.UTC(2027, 2, 20 + i, 14)).toISOString();
const FIXTURES = Array.from({ length: 10 }, (_, i) => ({
  sportmonksId: String(80001 + i),
  matchNumber: i + 1,
  round: `${i + 1}th Match`,
  startingAt: day(i),
  localTeamSmId: PAIRS[i % 5]![0],
  visitorTeamSmId: PAIRS[i % 5]![1],
  status: 'NS',
}));
const POSITIONS = ['WK', 'BAT', 'BAT', 'ALL', 'BWL', 'BWL'] as const;

async function liveLeague() {
  const ctx = await setup({ managers: 1 });
  const { db, commish, seasonId } = ctx;
  const m1 = ctx.managers[0]!;
  await importFixtures(db, commish, seasonId, FIXTURES);
  await buildSeasonGameweeks(db, commish, seasonId);
  await generateSchedule(db, commish, seasonId, 3);
  await publishSchedule(db, commish, seasonId);
  const teams = await db.select().from(team).orderBy(team.id);
  await assignTeam(db, commish, teams[0]!.id, commish.memberId);
  await assignTeam(db, commish, teams[1]!.id, m1.memberId);
  // 4 franchises × 6 players; team A gets franchises 1 and 2, team B gets 3 and 4.
  const ps = await db
    .insert(player)
    .values(Array.from({ length: 24 }, (_, i) => ({ name: `P${i}`, sportmonksId: String(5000 + i), position: POSITIONS[i % 6] })))
    .returning();
  await db.insert(seasonPlayer).values(ps.map((p, i) => ({ seasonId, playerId: p.id, franchiseSmId: String(1 + Math.floor(i / 6)) })));
  const A = teams[0]!.id;
  const B = teams[1]!.id;
  await db.insert(roster).values(ps.map((p, i) => ({ seasonId, teamId: i < 12 ? A : B, playerId: p.id, acquiredVia: 'draft' as const })));
  const gws = await db.select().from(gameweek).orderBy(gameweek.number);
  const [mu] = await db.select().from(matchup).where(and(eq(matchup.gameweekNumber, 1), eq(matchup.homeTeamId, A)));
  const [mu2] = await db.select().from(matchup).where(and(eq(matchup.gameweekNumber, 1), eq(matchup.awayTeamId, A)));
  return { ...ctx, m1, A, B, players: ps, gw1: gws[0]!, gw2: gws[1]!, matchupA: (mu ?? mu2)! };
}

const poll = (i: number, status: string, points: [number, number][] = [], extra: Partial<FixturePoll> = {}): FixturePoll => ({
  sportmonksId: String(80001 + i),
  status,
  startingAt: day(i),
  xi: null,
  progress: 0.5,
  players: points.length || status !== 'NS'
    ? points.map(([idx, half]) => ({
        sportmonksPlayerId: String(5000 + idx),
        teamSmId: String(1 + Math.floor(idx / 6)),
        totalHalfPoints: half,
        rulesVersion: 't20-v0.7',
        stats: {},
        components: [],
        flags: [],
      }))
    : null,
  flags: [],
  ...extra,
});

const before = (i: number, mins = 1) => new Date(Date.parse(day(i)) - mins * 60_000);
const after = (i: number, mins = 1) => new Date(Date.parse(day(i)) + mins * 60_000);

describe('sportmonks statuses', () => {
  it('@fc/rules groups statuses the same way as @fc/sportmonks', () => {
    for (const s of PRE_STATUSES) expect(fixtureGroup(s)).toBe('pre');
    for (const s of LIVE_STATUSES) expect(fixtureGroup(s)).toBe('live');
    for (const s of FINISHED_STATUSES) expect(fixtureGroup(s)).toBe('finished');
  });
});

describe('lineups', () => {
  it('starts each team with a full lineup, and copies it into the next gameweek once the previous one is live', async () => {
    const d = await liveLeague();
    expect((await activeGameweeks(d.db, d.seasonId)).map((g) => g.number)).toEqual([1]);
    const l = await getLineup(d.db, d.A, d.gw1.id, before(0, 60));
    expect(l.entries.filter((e) => e.slot !== 'BENCH')).toHaveLength(8);
    expect(l.entries.filter((e) => e.slot === 'BENCH')).toHaveLength(4);
    // a manager moves a bench player in; GW2 doesn't exist yet
    const bench = l.entries.find((e) => e.slot === 'BENCH')!;
    await moveLineupPlayer(d.db, d.commish, d.A, d.gw1.id, bench.playerId, { slot: 'FLEX', index: 0 }, before(0, 60));
    await applyFixturePoll(d.db, d.seasonId, poll(0, '1st Innings', [[0, 10]]), after(0));
    expect((await activeGameweeks(d.db, d.seasonId)).map((g) => g.number)).toEqual([1, 2]);
    await ensureAllLineups(d.db, d.seasonId, after(0));
    const l2 = await getLineup(d.db, d.A, d.gw2.id, after(0));
    expect(l2.entries.find((e) => e.playerId === bench.playerId)!.slot).toBe('FLEX');
    await d.close();
  });

  it('lets only the manager (or the commissioner, logged) swap unlocked players', async () => {
    const d = await liveLeague();
    const l = await getLineup(d.db, d.B, d.gw1.id, before(0, 60));
    const bench = l.entries.find((e) => e.slot === 'BENCH')!;
    await expect(moveLineupPlayer(d.db, d.m1, d.A, d.gw1.id, bench.playerId, { slot: 'FLEX', index: 0 })).rejects.toThrow(PermissionError);
    await moveLineupPlayer(d.db, d.m1, d.B, d.gw1.id, bench.playerId, { slot: 'FLEX', index: 0 }, before(0, 60));
    await expect(moveLineupPlayer(d.db, d.m1, d.B, d.gw1.id, bench.playerId, { slot: 'WK', index: 0 }, before(0, 60))).rejects.toThrow(LeagueError);
    await moveLineupPlayer(d.db, d.commish, d.B, d.gw1.id, bench.playerId, { slot: 'BENCH', index: 0 }, before(0, 60));
    expect((await listActivity(d.db, d.leagueId)).map((a) => a.kind)).toContain('lineup_forced');
    await d.close();
  });

  it("locks a player at his franchise's first fixture, even before a poll sees it", async () => {
    const d = await liveLeague();
    const l = await getLineup(d.db, d.A, d.gw1.id, after(0));
    const f1 = l.entries.filter((e) => e.franchiseSmId === '1');
    const f2 = l.entries.filter((e) => e.franchiseSmId === '2');
    expect(f1.every((e) => e.locked)).toBe(true);
    expect(f2.every((e) => e.locked)).toBe(true); // 1 v 2 is the first fixture
    const benchF1 = f1.find((e) => e.slot === 'BENCH');
    if (benchF1) {
      await expect(moveLineupPlayer(d.db, d.commish, d.A, d.gw1.id, benchF1.playerId, { slot: 'FLEX', index: 1 }, after(0))).rejects.toThrow(/locked/);
    }
    const lb = await getLineup(d.db, d.B, d.gw1.id, after(0));
    expect(lb.entries.every((e) => !e.locked)).toBe(true); // 3 v 4 is tomorrow
    // seen live 10 minutes early: locked then
    await applyFixturePoll(d.db, d.seasonId, poll(1, '1st Innings', []), new Date(Date.parse(day(1)) - 10 * 60_000));
    const lb2 = await getLineup(d.db, d.B, d.gw1.id, new Date(Date.parse(day(1)) - 5 * 60_000));
    expect(lb2.entries.every((e) => e.locked)).toBe(true);
    await d.close();
  });

  it('puts a player who joins after his fixture started on the bench, locked and scoring nothing', async () => {
    const d = await liveLeague();
    await getLineup(d.db, d.A, d.gw1.id, before(0));
    // A drops a bench player, then adds a franchise-1 player from the pool after fixture 1 started.
    const l = await getLineup(d.db, d.A, d.gw1.id, before(0));
    const benchP = l.entries.find((e) => e.slot === 'BENCH')!;
    await d.db.update(roster).set({ droppedAt: after(0).toISOString() }).where(eq(roster.playerId, benchP.playerId));
    const [np] = await d.db.insert(player).values({ name: 'Late', sportmonksId: '6000', position: 'BAT' }).returning();
    await d.db.insert(seasonPlayer).values({ seasonId: d.seasonId, playerId: np!.id, franchiseSmId: '1' });
    await d.db.insert(roster).values({ seasonId: d.seasonId, teamId: d.A, playerId: np!.id, acquiredVia: 'free_agent' });
    const l2 = await getLineup(d.db, d.A, d.gw1.id, after(0, 30));
    const late = l2.entries.find((e) => e.playerId === np!.id)!;
    expect(late).toMatchObject({ slot: 'BENCH', locked: true, forcedLock: true });
    expect(l2.entries.some((e) => e.playerId === benchP.playerId)).toBe(false);
    await d.close();
  });
});

describe('live scoring and gameweek close', () => {
  it('scores starters only, from provisional points, then settles and builds standings', async () => {
    const d = await liveLeague();
    const l = await getLineup(d.db, d.A, d.gw1.id, before(0));
    const starter = l.entries.find((e) => e.slot !== 'BENCH' && e.franchiseSmId === '1')!;
    const benched = l.entries.find((e) => e.slot === 'BENCH')!;
    const idx = (id: number) => d.players.findIndex((p) => p.id === id);
    await getLineup(d.db, d.B, d.gw1.id, before(0));
    const r = await applyFixturePoll(d.db, d.seasonId, poll(0, '1st Innings', [[idx(starter.playerId), 40], [idx(benched.playerId), 99]]), after(0));
    expect(r.changed).toBe(true);
    const [g1] = await d.db.select().from(gameweek).where(eq(gameweek.id, d.gw1.id));
    expect(g1!.state).toBe('live');
    let { scores } = await gameweekTeamScores(d.db, d.gw1.id);
    expect(scores.get(d.A)!.total).toBe(40);
    // a later poll corrects him; same points → unchanged
    expect((await applyFixturePoll(d.db, d.seasonId, poll(0, '2nd Innings', [[idx(starter.playerId), 50], [idx(benched.playerId), 99]]), after(0, 60))).changed).toBe(true);
    expect((await applyFixturePoll(d.db, d.seasonId, poll(0, '2nd Innings', [[idx(starter.playerId), 50], [idx(benched.playerId), 99]]), after(0, 61))).changed).toBe(false);
    ({ scores } = await gameweekTeamScores(d.db, d.gw1.id));
    expect(scores.get(d.A)!.total).toBe(50);

    // win probability while live
    await refreshWinProbabilities(d.db, d.gw1.id, after(0, 62), 500);
    const [m] = await d.db.select().from(matchup).where(eq(matchup.id, d.matchupA.id));
    expect(m!.homeWinProb).toBeGreaterThanOrEqual(0);
    expect(m!.homeWinProb).toBeLessThanOrEqual(1);

    // everything finishes; fixture 5 is postponed after GW1 went live → voided, scores nothing
    for (let i = 0; i < 4; i++) await applyFixturePoll(d.db, d.seasonId, poll(i, 'Finished', i === 0 ? [[idx(starter.playerId), 50]] : []), after(4, 600));
    await applyFixturePoll(d.db, d.seasonId, poll(4, 'Postp.', []), after(4, 600));
    const [f5] = await d.db.select().from(fixture).where(eq(fixture.sportmonksId, '80005'));
    expect(f5!.voided).toBe(true);
    const [g1b] = await d.db.select().from(gameweek).where(eq(gameweek.id, d.gw1.id));
    expect(g1b!.state).toBe('awaiting_close');

    await expect(closeGameweek(d.db, d.m1, d.gw1.id)).rejects.toThrow(PermissionError);
    await closeGameweek(d.db, SYSTEM, d.gw1.id, after(5, -300));
    const [settled] = await d.db.select().from(matchup).where(eq(matchup.id, d.matchupA.id));
    const aIsHome = settled!.homeTeamId === d.A;
    expect(aIsHome ? settled!.homePoints : settled!.awayPoints).toBe(50);
    expect(settled!.settledAt).not.toBeNull();
    expect((await d.db.select().from(playerMatch)).every((r) => r.final)).toBe(true);
    const standings = await seasonStandings(d.db, d.seasonId);
    expect(standings[0]).toMatchObject({ teamId: d.A, wins: 1, pointsFor: 50, rank: 1 });
    expect(standings).toHaveLength(12);

    // final: polls no longer change its points; a reopen needs a reason and unsettles
    await applyFixturePoll(d.db, d.seasonId, poll(0, 'Finished', [[idx(starter.playerId), 80]]), after(5));
    ({ scores } = await gameweekTeamScores(d.db, d.gw1.id));
    expect(scores.get(d.A)!.total).toBe(50);
    await expect(reopenGameweek(d.db, d.commish, d.gw1.id, ' ')).rejects.toThrow(/reason/);
    await reopenGameweek(d.db, d.commish, d.gw1.id, 'Scorer fixed a catch');
    expect(await seasonStandings(d.db, d.seasonId).then((s) => s[0]!.wins + s[1]!.wins)).toBe(0);
    const kinds = (await listActivity(d.db, d.leagueId)).map((a) => a.kind);
    expect(kinds).toEqual(expect.arrayContaining(['gameweek_state', 'gameweek_closed', 'gameweek_reopened']));
    await d.close();
  });

  it('lets the commissioner close a live gameweek early', async () => {
    const d = await liveLeague();
    await applyFixturePoll(d.db, d.seasonId, poll(0, '1st Innings', []), after(0));
    await closeGameweek(d.db, d.commish, d.gw1.id, after(0, 5));
    const acts = await listActivity(d.db, d.leagueId);
    expect(acts.find((a) => a.kind === 'gameweek_closed')!.summary).toMatch(/early/);
    await expect(closeGameweek(d.db, d.commish, d.gw1.id)).rejects.toThrow(/already final/);
    await d.close();
  });

  it('keeps lineup rows per gameweek', async () => {
    const d = await liveLeague();
    await ensureAllLineups(d.db, d.seasonId, before(0));
    const rows = await d.db.select().from(lineupEntry);
    expect(rows.filter((r) => r.gameweekId === d.gw1.id)).toHaveLength(24);
    expect(rows.filter((r) => r.gameweekId === d.gw2.id)).toHaveLength(0);
    await d.close();
  });
});

describe('scoreboard and matchup detail', () => {
  it('shows live totals, both lineups and projections', async () => {
    const d = await liveLeague();
    const l = await getLineup(d.db, d.A, d.gw1.id, before(0));
    const starter = l.entries.find((e) => e.slot !== 'BENCH' && e.franchiseSmId === '1')!;
    const idx = d.players.findIndex((p) => p.id === starter.playerId);
    await applyFixturePoll(d.db, d.seasonId, poll(0, '1st Innings', [[idx, 30]]), after(0));
    const board = await gameweekScoreboard(d.db, d.seasonId, 1);
    expect(board.matchups).toHaveLength(6);
    const mine = board.matchups.find((m) => m.id === d.matchupA.id)!;
    expect(mine.homeTeamId === d.A ? mine.homePoints : mine.awayPoints).toBe(30);
    const detail = await matchupDetail(d.db, d.matchupA.id, after(0));
    expect(detail!.home!.entries.length + detail!.away!.entries.length).toBeGreaterThanOrEqual(12);
    const proj = await gameweekProjections(d.db, d.gw1.id);
    expect([...proj.values()].every((v) => v >= 0)).toBe(true);
    expect(await matchupDetail(d.db, 999999)).toBeNull();
    await d.close();
  });
});
