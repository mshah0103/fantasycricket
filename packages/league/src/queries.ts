import { asc, eq } from 'drizzle-orm';
import { fixture, gameweek, league, matchup, member, team, type Db } from '@fc/db';
import { currentSeason } from './season';

export async function getLeagueOverview(db: Db, leagueId: number) {
  const [l] = await db.select().from(league).where(eq(league.id, leagueId));
  if (!l) return null;
  const s = await currentSeason(db, leagueId);
  const members = await db.select().from(member).where(eq(member.leagueId, leagueId)).orderBy(asc(member.id));
  const teams = s
    ? await db
        .select({ id: team.id, name: team.name, memberId: team.memberId, managerEmail: member.email, faab: team.faab })
        .from(team)
        .leftJoin(member, eq(team.memberId, member.id))
        .where(eq(team.seasonId, s.id))
        .orderBy(asc(team.id))
    : [];
  return { league: l, season: s, members, teams };
}

export type LeagueOverview = NonNullable<Awaited<ReturnType<typeof getLeagueOverview>>>;

/** Gameweeks with their fixtures and matchups, plus fixtures without a gameweek. */
export async function getSeasonSchedule(db: Db, seasonId: number) {
  const gws = await db.select().from(gameweek).where(eq(gameweek.seasonId, seasonId)).orderBy(asc(gameweek.number));
  const fxs = await db.select().from(fixture).where(eq(fixture.seasonId, seasonId)).orderBy(asc(fixture.startingAt), asc(fixture.id));
  const teams = new Map((await db.select().from(team).where(eq(team.seasonId, seasonId))).map((t) => [t.id, t]));
  const ms = await db.select().from(matchup).where(eq(matchup.seasonId, seasonId)).orderBy(asc(matchup.gameweekNumber), asc(matchup.id));
  const matchups = ms.map((m) => ({
    ...m,
    homeTeamName: teams.get(m.homeTeamId)?.name ?? '?',
    awayTeamName: teams.get(m.awayTeamId)?.name ?? '?',
  }));
  const numbers = new Set([...gws.map((g) => g.number), ...ms.map((m) => m.gameweekNumber)]);
  const weeks = [...numbers].sort((a, b) => a - b).map((n) => {
    const g = gws.find((x) => x.number === n) ?? null;
    return {
      number: n,
      gameweek: g,
      fixtures: g ? fxs.filter((f) => f.gameweekId === g.id) : [],
      matchups: matchups.filter((m) => m.gameweekNumber === n),
    };
  });
  return { weeks, unassignedFixtures: fxs.filter((f) => f.gameweekId === null) };
}
