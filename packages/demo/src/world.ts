import { and, asc, eq } from 'drizzle-orm';
import { player, seasonPlayer, type Db } from '@fc/db';
import type { FixturePoll } from '@fc/league';
import { scorePlayerMatch } from '@fc/scoring';
import { hash32, pickXI, progressAfter, simulateMatch, statsAfter, statusAfter, type MatchLog, type SimPlayer } from './sim';

/** Every demo id starts with this, so demo data can never be mistaken for Sportmonks data. */
export const DEMO_PREFIX = 'demo-';

/** Each franchise's squad in a season (Sportmonks-style ids), in a stable order. */
export async function seasonSquads(db: Db, seasonId: number): Promise<Map<string, SimPlayer[]>> {
  const rows = await db
    .select({ smId: player.sportmonksId, position: player.position, franchise: seasonPlayer.franchiseSmId })
    .from(seasonPlayer)
    .innerJoin(player, eq(player.id, seasonPlayer.playerId))
    .where(and(eq(seasonPlayer.seasonId, seasonId), eq(seasonPlayer.inSquad, true)))
    .orderBy(asc(player.sportmonksId));
  const out = new Map<string, SimPlayer[]>();
  for (const r of rows) {
    if (!r.franchise || !r.smId) continue;
    const list = out.get(r.franchise) ?? [];
    list.push({ smId: r.smId, position: r.position });
    out.set(r.franchise, list);
  }
  return out;
}

/** The simulated match for a fixture: both XIs and the full ball-by-ball log, fixed by the fixture id. */
export function fixtureMatch(
  f: { sportmonksId: string; localTeamSmId: string; visitorTeamSmId: string },
  squads: ReadonlyMap<string, SimPlayer[]>,
): MatchLog {
  const seed = hash32(`xi:${f.sportmonksId}`);
  return simulateMatch(
    f.sportmonksId,
    { teamSmId: f.localTeamSmId, xi: pickXI(squads.get(f.localTeamSmId) ?? [], seed) },
    { teamSmId: f.visitorTeamSmId, xi: pickXI(squads.get(f.visitorTeamSmId) ?? [], seed ^ 0x9e3779b9) },
  );
}

/** What a worker poll would hand `applyFixturePoll` after `k` deliveries of the match. */
export function pollAfter(log: MatchLog, k: number, startingAt: string): FixturePoll {
  const status = statusAfter(log, k);
  return {
    sportmonksId: log.fixtureId,
    status,
    startingAt,
    xi: { playing: log.innings.flatMap((i) => i.xi), substitutes: [] },
    progress: progressAfter(log, k),
    players:
      k <= 0
        ? null
        : statsAfter(log, k).map((stats) => {
            const score = scorePlayerMatch(stats);
            return {
              sportmonksPlayerId: stats.playerId,
              teamSmId: stats.teamId,
              totalHalfPoints: score.totalHalfPoints,
              rulesVersion: score.rulesVersion,
              stats: stats as unknown as Record<string, unknown>,
              components: score.components,
              flags: score.flags,
            };
          }),
    flags: [],
  };
}
