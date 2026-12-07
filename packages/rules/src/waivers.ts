import { nextDailyRunTime } from './live';

const H12 = 12 * 3_600_000;

/**
 * When a player comes off waivers (spec §7.3, §8, §9): the first daily run at least 12 hours after the latest of
 * the draft ending, his first appearance in the pool, and his last drop taking effect. Null before the draft.
 */
export function waiverClearsAt(events: { draftCompletedAt: string | null; firstSeenAt: string | null; lastDroppedAt: string | null }): Date | null {
  if (!events.draftCompletedAt) return null;
  const t = Math.max(...[events.draftCompletedAt, events.firstSeenAt, events.lastDroppedAt].filter((x): x is string => !!x).map((x) => new Date(x).getTime()));
  return nextDailyRunTime(new Date(t + H12));
}

/**
 * Waiver priority (spec §9), best first: lower win %, then lower points for. Before any results, the random order
 * fixed at the draft. Ties fall back to that order too.
 */
export function waiverPriority(
  tiebreak: readonly number[],
  standings: readonly { teamId: number; winPct: number; pointsFor: number; games: number }[],
): number[] {
  const pos = (id: number) => {
    const i = tiebreak.indexOf(id);
    return i < 0 ? 1e6 + id : i;
  };
  const teams = [...new Set([...tiebreak, ...standings.map((s) => s.teamId)])];
  if (!standings.some((s) => s.games > 0)) return teams.sort((a, b) => pos(a) - pos(b));
  const by = new Map(standings.map((s) => [s.teamId, s]));
  return teams.sort((a, b) => {
    const x = by.get(a);
    const y = by.get(b);
    return (x?.winPct ?? 0) - (y?.winPct ?? 0) || (x?.pointsFor ?? 0) - (y?.pointsFor ?? 0) || pos(a) - pos(b);
  });
}

/** Claims in processing order (spec §9): highest bid first, then waiver priority, then oldest claim. */
export function orderClaims<T extends { id: number; teamId: number; bid: number; createdAt: string }>(claims: readonly T[], priority: readonly number[]): T[] {
  const rank = (t: number) => {
    const i = priority.indexOf(t);
    return i < 0 ? 1e6 : i;
  };
  return [...claims].sort(
    (a, b) => b.bid - a.bid || rank(a.teamId) - rank(b.teamId) || new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime() || a.id - b.id,
  );
}

/** Trades process at the first daily run at least 12 hours after acceptance (spec §10.1). */
export function tradeEarliestRun(acceptedAt: string): Date {
  return nextDailyRunTime(new Date(new Date(acceptedAt).getTime() + H12));
}
