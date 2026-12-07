import { scorePlayerMatch } from '@fc/scoring';
import { normalizeFixture, statusGroup, type ScoreCatalog } from '@fc/sportmonks';
import type { FixturePoll } from '@fc/league';

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => !!x && typeof x === 'object' && !Array.isArray(x);
const list = (x: unknown): Obj[] => {
  const v = isObj(x) && 'data' in x ? x.data : x;
  return Array.isArray(v) ? v.filter(isObj) : [];
};

/** Regulation balls in a T20 (two innings of 20 overs). */
const T20_BALLS = 240;

/**
 * Share of the match bowled: distinct (innings, ball number) pairs in the regulation innings over 240. Wides and
 * no-balls repeat a ball number, so they don't count. Rain-shortened matches read low, which only makes the
 * in-progress simulation a little generous.
 */
export function matchProgress(data: Obj): number {
  const seen = new Set<string>();
  for (const b of list(data.balls)) {
    const sb = String(b.scoreboard ?? '');
    if (sb !== 'S1' && sb !== 'S2') continue;
    seen.add(`${sb}:${String(b.ball)}`);
  }
  return Math.min(1, seen.size / T20_BALLS);
}

/** The published XI and named substitutes (FIELD_MAP §8: `lineup.substitution` marks the five named subs). */
export function lineupOf(data: Obj): { playing: string[]; substitutes: string[] } | null {
  const rows = list(data.lineup);
  if (rows.length === 0) return null;
  const playing: string[] = [];
  const substitutes: string[] = [];
  for (const r of rows) {
    const pivot = isObj(r.lineup) ? r.lineup : {};
    (pivot.substitution === true ? substitutes : playing).push(String(r.id));
  }
  return { playing, substitutes };
}

/**
 * One Sportmonks fixture body → a poll for `applyFixturePoll` (spec §11 steps 2–3): normalized, scored per player.
 * A pre-match body carries only the status and lineups.
 */
export function pollFromBody(raw: unknown, catalog: ScoreCatalog): FixturePoll {
  const data = isObj(raw) && isObj(raw.data) ? raw.data : null;
  if (!data) throw new Error('Fixture body has no data object');
  const status = String(data.status ?? '');
  const base = {
    sportmonksId: String(data.id),
    status,
    startingAt: new Date(String(data.starting_at)).toISOString(),
    xi: lineupOf(data),
    progress: matchProgress(data),
  };
  if (statusGroup(status) === 'pre') return { ...base, players: null, flags: [] };
  const n = normalizeFixture(raw, catalog);
  return {
    ...base,
    players: n.players.map((stats) => {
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
    flags: n.flags,
  };
}
