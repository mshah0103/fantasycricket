import { and, asc, eq, inArray } from 'drizzle-orm';
import { gameweek, lineupEntry, matchup, player, seasonPlayer, team, type Db } from '@fc/db';
import { gameweekContext, getLineup } from './lineups';
import { gameweekTeamScores, remainingMatches } from './live';
import { projectionModel } from './playerQueries';

/**
 * Each lineup player's projected points still to come this gameweek (spec §12.4 gameweek projection), half-points:
 * per-match projection × chance (1/0 once the XI is out) × share of each remaining fixture still to play.
 */
export async function gameweekProjections(db: Db, gameweekId: number): Promise<Map<number, number>> {
  const ctx = await gameweekContext(db, gameweekId);
  const ids = [...new Set((await db.select({ id: lineupEntry.playerId }).from(lineupEntry).where(eq(lineupEntry.gameweekId, gameweekId))).map((r) => r.id))];
  if (ids.length === 0) return new Map();
  const model = await projectionModel(db, ctx.gw.seasonId);
  const ps = await db
    .select({ id: player.id, sm: player.sportmonksId, fr: seasonPlayer.franchiseSmId })
    .from(player)
    .leftJoin(seasonPlayer, and(eq(seasonPlayer.playerId, player.id), eq(seasonPlayer.seasonId, ctx.gw.seasonId)))
    .where(inArray(player.id, ids));
  const out = new Map<number, number>();
  for (const p of ps) {
    const base = model.base.get(p.id) ?? 0;
    const chance = model.projections.get(p.id)?.chance ?? 0;
    out.set(p.id, remainingMatches(ctx.fixtures, p.fr ?? null, p.sm, chance).reduce((s, m) => s + base * m.chance * m.scale, 0));
  }
  return out;
}

/** A gameweek's matchups with live (or settled) totals and win probability (spec §11 league scoreboard). */
export async function gameweekScoreboard(db: Db, seasonId: number, gameweekNumber: number) {
  const [gw] = await db.select().from(gameweek).where(and(eq(gameweek.seasonId, seasonId), eq(gameweek.number, gameweekNumber)));
  const ms = await db.select().from(matchup).where(and(eq(matchup.seasonId, seasonId), eq(matchup.gameweekNumber, gameweekNumber))).orderBy(asc(matchup.id));
  const names = new Map((await db.select().from(team).where(eq(team.seasonId, seasonId))).map((t) => [t.id, t.name]));
  const live = gw && gw.state !== 'final' ? (await gameweekTeamScores(db, gw.id)).scores : null;
  return {
    gameweek: gw ?? null,
    matchups: ms.map((m) => ({
      id: m.id,
      homeTeamId: m.homeTeamId,
      awayTeamId: m.awayTeamId,
      homeName: names.get(m.homeTeamId) ?? '?',
      awayName: names.get(m.awayTeamId) ?? '?',
      homePoints: live ? (live.get(m.homeTeamId)?.total ?? 0) : (m.homePoints ?? 0),
      awayPoints: live ? (live.get(m.awayTeamId)?.total ?? 0) : (m.awayPoints ?? 0),
      settled: m.settledAt !== null,
      round: m.round,
      homeWinProb: m.homeWinProb,
      winProbAt: m.winProbAt,
    })),
  };
}

/** One matchup: both lineups with points and projections. */
export async function matchupDetail(db: Db, matchupId: number, now: Date = new Date()) {
  const [m] = await db.select().from(matchup).where(eq(matchup.id, matchupId));
  if (!m) return null;
  const [gw] = await db.select().from(gameweek).where(and(eq(gameweek.seasonId, m.seasonId), eq(gameweek.number, m.gameweekNumber)));
  const names = new Map((await db.select().from(team).where(inArray(team.id, [m.homeTeamId, m.awayTeamId]))).map((t) => [t.id, t.name]));
  if (!gw) return { matchup: m, gameweek: null, home: null, away: null, homeName: names.get(m.homeTeamId) ?? '?', awayName: names.get(m.awayTeamId) ?? '?', projections: new Map<number, number>() };
  const [home, away, projections] = await Promise.all([
    getLineup(db, m.homeTeamId, gw.id, now),
    getLineup(db, m.awayTeamId, gw.id, now),
    gameweekProjections(db, gw.id),
  ]);
  return { matchup: m, gameweek: gw, home, away, homeName: names.get(m.homeTeamId) ?? '?', awayName: names.get(m.awayTeamId) ?? '?', projections };
}

export async function seasonGameweeks(db: Db, seasonId: number) {
  return db.select().from(gameweek).where(eq(gameweek.seasonId, seasonId)).orderBy(asc(gameweek.number));
}
