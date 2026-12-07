/**
 * Per-match projections (spec §12.4). Advisory only. All scores are half-points (numbers, may be fractional
 * once averaged); callers round for display.
 */
export interface ProjectionParams {
  /** Recency weighting: a match this many matches back counts half as much as the latest one. */
  halfLifeMatches: number;
  /** Shrinkage: the position average counts as this many extra (weight-1) matches. */
  shrinkMatches: number;
}

/** Tuned by the backtest (docs/projections-backtest.md); update both together. */
export const DEFAULT_PARAMS: ProjectionParams = { halfLifeMatches: 20, shrinkMatches: 4 };

/** Weights for `n` matches ordered oldest → newest: the newest has weight 1. */
export function recencyWeights(n: number, halfLifeMatches: number): number[] {
  const decay = Math.pow(0.5, 1 / halfLifeMatches);
  return Array.from({ length: n }, (_, i) => Math.pow(decay, n - 1 - i));
}

/**
 * Recency-weighted mean of `history` (oldest → newest), shrunk toward `positionMean`. With no history this is
 * the position mean. Does not include the chance of playing; multiply by it.
 */
export function perMatchProjection(history: readonly number[], positionMean: number, params: ProjectionParams = DEFAULT_PARAMS): number {
  const w = recencyWeights(history.length, params.halfLifeMatches);
  let num = params.shrinkMatches * positionMean;
  let den = params.shrinkMatches;
  history.forEach((x, i) => {
    num += w[i]! * x;
    den += w[i]!;
  });
  return den === 0 ? positionMean : num / den;
}

/** Weighted percentile (q in [0,1]) by the midpoint rule; values need not be sorted. */
export function weightedPercentile(values: readonly number[], weights: readonly number[], q: number): number {
  if (values.length === 0) return 0;
  const pairs = values.map((v, i) => [v, weights[i] ?? 0] as const).sort((a, b) => a[0] - b[0]);
  const total = pairs.reduce((s, [, w]) => s + w, 0);
  if (total === 0) return pairs[Math.floor(q * (pairs.length - 1))]![0];
  let cum = 0;
  for (const [v, w] of pairs) {
    cum += w;
    if (cum / total >= q) return v;
  }
  return pairs[pairs.length - 1]![0];
}

/** Typical low and high: recency-weighted 25th and 75th percentiles of past match scores (spec §12.4). */
export function projectionRange(history: readonly number[], params: ProjectionParams = DEFAULT_PARAMS): { low: number; high: number } | null {
  if (history.length === 0) return null;
  const w = recencyWeights(history.length, params.halfLifeMatches);
  return { low: weightedPercentile(history, w, 0.25), high: weightedPercentile(history, w, 0.75) };
}

/**
 * Chance of playing (spec §12.4): the share of his franchise's recent matches (last 5) in which he appeared.
 * `appeared` is ordered oldest → newest, one entry per franchise match. Empty → null (caller uses a default).
 */
export function chanceOfPlaying(appeared: readonly boolean[], window = 5): number | null {
  const recent = appeared.slice(-window);
  if (recent.length === 0) return null;
  return recent.filter(Boolean).length / recent.length;
}
