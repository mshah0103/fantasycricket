import { DEFAULT_PARAMS, perMatchProjection, type ProjectionParams } from './projection';

export interface BacktestRow {
  playerId: string;
  fixtureId: string;
  startingAt: string;
  year: number;
  /** half-points */
  points: number;
  /** League position, or null (Unclassified: shrinks toward the all-player mean). */
  position: string | null;
}

export interface BacktestResult {
  params: ProjectionParams;
  predictions: number;
  modelMae: number;
  baselineMae: number;
  perYear: { year: number; predictions: number; modelMae: number; baselineMae: number }[];
}

interface Acc { sum: number; n: number }
const mean = (a: Acc | undefined) => (a && a.n > 0 ? a.sum / a.n : undefined);

/**
 * Spec §12.4 backtest gate: walk every match in time order and predict each player's score using only earlier
 * matches. Model: recency-weighted mean of all his earlier IPL matches, shrunk toward the position mean.
 * Baseline: his season-to-date average, else his previous season's average, else the position mean.
 * Only predictions in `evalYears` are scored; earlier years only build history. Units: half-points.
 */
export function backtest(rows: readonly BacktestRow[], evalYears: readonly number[], params: ProjectionParams = DEFAULT_PARAMS): BacktestResult {
  const sorted = [...rows].sort((a, b) => (a.startingAt < b.startingAt ? -1 : a.startingAt > b.startingAt ? 1 : a.fixtureId.localeCompare(b.fixtureId)));
  const history = new Map<string, number[]>();
  const byPlayerYear = new Map<string, Acc>();
  const byPosition = new Map<string, Acc>();
  const all: Acc = { sum: 0, n: 0 };
  const evalSet = new Set(evalYears);
  const perYear = new Map<number, { n: number; model: number; base: number }>();

  let i = 0;
  while (i < sorted.length) {
    // All rows of one fixture are predicted before any of them is added to history.
    const fixtureId = sorted[i]!.fixtureId;
    let j = i;
    while (j < sorted.length && sorted[j]!.fixtureId === fixtureId) j++;
    const batch = sorted.slice(i, j);
    if (evalSet.has(batch[0]!.year)) {
      for (const r of batch) {
        const posMean = mean(byPosition.get(r.position ?? '?')) ?? mean(all) ?? 0;
        const model = perMatchProjection(history.get(r.playerId) ?? [], posMean, params);
        const base =
          mean(byPlayerYear.get(`${r.playerId}:${r.year}`)) ?? mean(byPlayerYear.get(`${r.playerId}:${r.year - 1}`)) ?? posMean;
        const y = perYear.get(r.year) ?? { n: 0, model: 0, base: 0 };
        y.n++;
        y.model += Math.abs(model - r.points);
        y.base += Math.abs(base - r.points);
        perYear.set(r.year, y);
      }
    }
    for (const r of batch) {
      const h = history.get(r.playerId) ?? [];
      h.push(r.points);
      history.set(r.playerId, h);
      const k = `${r.playerId}:${r.year}`;
      const py = byPlayerYear.get(k) ?? { sum: 0, n: 0 };
      py.sum += r.points;
      py.n++;
      byPlayerYear.set(k, py);
      const pk = r.position ?? '?';
      const pp = byPosition.get(pk) ?? { sum: 0, n: 0 };
      pp.sum += r.points;
      pp.n++;
      byPosition.set(pk, pp);
      all.sum += r.points;
      all.n++;
    }
    i = j;
  }

  const years = [...perYear.entries()].sort(([a], [b]) => a - b);
  const n = years.reduce((s, [, y]) => s + y.n, 0);
  return {
    params,
    predictions: n,
    modelMae: n ? years.reduce((s, [, y]) => s + y.model, 0) / n : 0,
    baselineMae: n ? years.reduce((s, [, y]) => s + y.base, 0) / n : 0,
    perYear: years.map(([year, y]) => ({ year, predictions: y.n, modelMae: y.model / y.n, baselineMae: y.base / y.n })),
  };
}

/** Picks the params with the lowest model MAE on `tuneYears` from a grid. */
export function tune(
  rows: readonly BacktestRow[],
  tuneYears: readonly number[],
  grid: { halfLifeMatches: number[]; shrinkMatches: number[] } = { halfLifeMatches: [5, 10, 15, 20, 30, 45, 70], shrinkMatches: [0, 2, 4, 8, 12, 20] },
): { best: ProjectionParams; results: BacktestResult[] } {
  const results: BacktestResult[] = [];
  for (const h of grid.halfLifeMatches) for (const s of grid.shrinkMatches) results.push(backtest(rows, tuneYears, { halfLifeMatches: h, shrinkMatches: s }));
  results.sort((a, b) => a.modelMae - b.modelMae);
  return { best: results[0]!.params, results };
}
