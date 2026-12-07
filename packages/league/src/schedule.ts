import { randomInt } from 'node:crypto';
import { asc, eq } from 'drizzle-orm';
import { matchup, season, team, type Db } from '@fc/db';
import { roundRobin } from '@fc/rules';
import { LeagueError, requireCommissioner, type Actor } from './actor';
import { logActivity } from './activity';
import { getSeason } from './season';
import { inTx } from './tx';

/**
 * Generates the regular-season round robin (spec §6): one round per gameweek, GW1 … GW(n−1).
 * Replaces any unpublished draft. The seed is stored so the schedule can be reproduced.
 */
export async function generateSchedule(db: Db, actor: Actor, seasonId: number, seed?: number) {
  const s = await getSeason(db, seasonId);
  requireCommissioner(actor, s.leagueId);
  if (s.schedulePublishedAt) throw new LeagueError('The schedule is already published');
  const useSeed = seed ?? randomInt(1, 2 ** 31 - 1);
  if (!Number.isInteger(useSeed) || useSeed < 0 || useSeed >= 2 ** 31) throw new LeagueError('Seed must be a 31-bit integer');
  return inTx(db, async (tx) => {
    const teams = await tx.select().from(team).where(eq(team.seasonId, seasonId)).orderBy(asc(team.id));
    let rounds: [string, string][][];
    try {
      rounds = roundRobin(teams.map((t) => String(t.id)), useSeed);
    } catch (e) {
      throw new LeagueError((e as Error).message);
    }
    await tx.delete(matchup).where(eq(matchup.seasonId, seasonId));
    await tx.insert(matchup).values(
      rounds.flatMap((pairs, r) =>
        pairs.map(([home, away]) => ({
          seasonId,
          gameweekNumber: r + 1,
          homeTeamId: Number(home),
          awayTeamId: Number(away),
        })),
      ),
    );
    await tx.update(season).set({ scheduleSeed: useSeed }).where(eq(season.id, seasonId));
    await logActivity(tx, s.leagueId, actor, 'schedule_generated', `Generated a draft schedule (GW1–GW${rounds.length}, seed ${useSeed})`, {
      seed: useSeed,
      rounds: rounds.length,
    });
    return { seed: useSeed, rounds: rounds.length };
  });
}

export async function publishSchedule(db: Db, actor: Actor, seasonId: number) {
  const s = await getSeason(db, seasonId);
  requireCommissioner(actor, s.leagueId);
  if (s.schedulePublishedAt) throw new LeagueError('The schedule is already published');
  return inTx(db, async (tx) => {
    const ms = await tx.select({ id: matchup.id }).from(matchup).where(eq(matchup.seasonId, seasonId)).limit(1);
    if (ms.length === 0) throw new LeagueError('Generate a schedule before publishing it');
    const at = new Date().toISOString();
    await tx.update(season).set({ schedulePublishedAt: at }).where(eq(season.id, seasonId));
    await logActivity(tx, s.leagueId, actor, 'schedule_published', `Published the schedule (seed ${s.scheduleSeed})`, {
      seed: s.scheduleSeed,
    });
  });
}
