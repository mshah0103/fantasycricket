export interface RankInput { playerId: number; position: string | null; matches: number; total: number }
export interface Ranked extends RankInput { ppm: number; rank: number | null; ppmRank: number | null }

/** Minimum matches in a season for a points-per-match rank (spec §12.2, my call). */
export const PPM_MIN_MATCHES = 4;

/**
 * Positional ranks for one season (spec §12.2): competition ranking ("1, 2, 2, 4") within each position, by total
 * points, and separately by points per match among players with at least 4 matches. Unclassified players
 * (no position) get no rank.
 */
export function rankByPosition(rows: readonly RankInput[]): Ranked[] {
  const out: Ranked[] = rows.map((r) => ({ ...r, ppm: r.matches ? r.total / r.matches : 0, rank: null, ppmRank: null }));
  const byPos = new Map<string, Ranked[]>();
  for (const r of out) if (r.position) byPos.set(r.position, [...(byPos.get(r.position) ?? []), r]);
  for (const group of byPos.values()) {
    const assign = (list: Ranked[], key: 'total' | 'ppm', field: 'rank' | 'ppmRank') => {
      list.sort((a, b) => b[key] - a[key]);
      list.forEach((r, i) => {
        r[field] = i > 0 && list[i - 1]![key] === r[key] ? list[i - 1]![field] : i + 1;
      });
    };
    assign([...group], 'total', 'rank');
    assign(group.filter((r) => r.matches >= PPM_MIN_MATCHES), 'ppm', 'ppmRank');
  }
  return out;
}
