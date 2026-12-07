import { mulberry32 } from '@fc/rules';
import { DEFAULT_PARAMS, recencyWeights, type ProjectionParams } from './projection';

/** A discrete score distribution (half-points) with weights; built once per player, sampled many times. */
export interface ScoreDistribution {
  values: number[];
  /** Cumulative weights, last = total. */
  cumulative: number[];
}

function distribution(values: number[], weights: number[]): ScoreDistribution {
  const cumulative: number[] = [];
  let sum = 0;
  for (const w of weights) cumulative.push((sum += w));
  return { values, cumulative };
}

/** Players with fewer than this many past matches draw from a blend with their position (spec §12.4). */
export const BLEND_BELOW_MATCHES = 10;

/**
 * A starter's per-match score distribution (spec §12.4): his own past IPL scores, recency-weighted; with fewer than
 * 10 matches, blended with his position's scores so his own history carries n/10 of the weight.
 */
export function playerDistribution(
  history: readonly number[],
  positionScores: readonly number[],
  params: ProjectionParams = DEFAULT_PARAMS,
): ScoreDistribution {
  const own = recencyWeights(history.length, params.halfLifeMatches);
  const ownTotal = own.reduce((a, b) => a + b, 0);
  if (history.length >= BLEND_BELOW_MATCHES || positionScores.length === 0) {
    return history.length ? distribution([...history], own) : distribution([0], [1]);
  }
  const ownShare = history.length / BLEND_BELOW_MATCHES;
  const posW = (1 - ownShare) / positionScores.length;
  return distribution(
    [...history, ...positionScores],
    [...own.map((w) => (ownTotal ? (w / ownTotal) * ownShare : 0)), ...positionScores.map(() => posW)],
  );
}

function sample(d: ScoreDistribution, r: number): number {
  const total = d.cumulative[d.cumulative.length - 1] ?? 0;
  if (total <= 0) return 0;
  const x = r * total;
  let lo = 0;
  let hi = d.cumulative.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (d.cumulative[mid]! > x) hi = mid;
    else lo = mid + 1;
  }
  return d.values[lo]!;
}

/** One of a starter's remaining fixtures in the gameweek. */
export interface RemainingMatch {
  /** Chance he plays (1 or 0 once the XI is out). */
  chance: number;
  /** Share of the match still to be bowled: 1 before it starts (spec §12.4: in-progress matches are scaled). */
  scale: number;
}

export interface SimStarter {
  dist: ScoreDistribution;
  remaining: RemainingMatch[];
}

export interface SimTeam {
  /** Points already banked this gameweek (final or provisional). */
  banked: number;
  starters: SimStarter[];
}

export interface WinProbability {
  home: number;
  away: number;
  tie: number;
}

export const WIN_PROB_RUNS = 10_000;

/**
 * Monte Carlo win probability (spec §12.4). Players are independent. Deterministic for the same seed and inputs.
 * A matchup with nothing left to play is decided by the banked points.
 */
export function winProbability(home: SimTeam, away: SimTeam, opts: { runs?: number; seed?: number } = {}): WinProbability {
  const runs = opts.runs ?? WIN_PROB_RUNS;
  const rand = mulberry32(opts.seed ?? 1);
  const simulate = (t: SimTeam) => {
    let total = t.banked;
    for (const s of t.starters) {
      for (const m of s.remaining) {
        const play = rand() < m.chance;
        const r = rand(); // drawn either way, so one player's chance doesn't shift everyone else's stream
        if (play) total += sample(s.dist, r) * m.scale;
      }
    }
    return total;
  };
  let h = 0;
  let a = 0;
  let tie = 0;
  for (let i = 0; i < runs; i++) {
    const x = simulate(home);
    const y = simulate(away);
    if (x > y) h++;
    else if (y > x) a++;
    else tie++;
  }
  return { home: h / runs, away: a / runs, tie: tie / runs };
}
