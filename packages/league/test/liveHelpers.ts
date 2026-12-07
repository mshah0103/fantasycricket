import { and, eq } from 'drizzle-orm';
import { gameweek, matchup, player, roster, seasonPlayer, team } from '@fc/db';
import {
  assignTeam, buildSeasonGameweeks, generateSchedule, importFixtures, publishSchedule, type FixturePoll,
} from '../src/index';
import { setup } from './helpers';

// Two gameweeks of five fixtures among franchises 1–4; one fixture a day at 14:00 UTC from 2027-03-20.
const PAIRS: [string, string][] = [['1', '2'], ['3', '4'], ['1', '3'], ['2', '4'], ['1', '4']];
export const day = (i: number) => new Date(Date.UTC(2027, 2, 20 + i, 14)).toISOString();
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

export async function liveLeague() {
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

export const poll = (i: number, status: string, points: [number, number][] = [], extra: Partial<FixturePoll> = {}): FixturePoll => ({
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

export const before = (i: number, mins = 1) => new Date(Date.parse(day(i)) - mins * 60_000);
export const after = (i: number, mins = 1) => new Date(Date.parse(day(i)) + mins * 60_000);

