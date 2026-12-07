import { describe, it, expect } from 'vitest';
import {
  backtest, chanceOfPlaying, perMatchProjection, projectionRange, recencyWeights, tune, weightedPercentile,
  type BacktestRow,
} from '../src/index';

describe('perMatchProjection', () => {
  it('is the position mean with no history', () => {
    expect(perMatchProjection([], 50)).toBe(50);
  });
  it('weights recent matches more', () => {
    const p = { halfLifeMatches: 1, shrinkMatches: 0 };
    // weights 0.5 (old) and 1 (new): (0.5*0 + 1*90) / 1.5 = 60
    expect(perMatchProjection([0, 90], 0, p)).toBeCloseTo(60);
    expect(recencyWeights(3, 1)).toEqual([0.25, 0.5, 1]);
  });
  it('shrinks a short history toward the position mean', () => {
    const p = { halfLifeMatches: 1000, shrinkMatches: 4 };
    // one match of 100 and 4 pseudo-matches of 40: 160 / 5 ≈ 52
    expect(perMatchProjection([100], 40, p)).toBeCloseTo(52, 0);
    // a long history barely moves
    expect(perMatchProjection(Array(200).fill(100), 40, p)).toBeGreaterThan(98);
  });
});

describe('range and chance of playing', () => {
  it('weighted percentiles', () => {
    expect(weightedPercentile([10, 20, 30, 40], [1, 1, 1, 1], 0.25)).toBe(10);
    expect(weightedPercentile([10, 20, 30, 40], [1, 1, 1, 1], 0.75)).toBe(30);
    expect(weightedPercentile([10, 40], [1, 9], 0.25)).toBe(40);
    expect(projectionRange([])).toBeNull();
    const r = projectionRange([0, 10, 20, 30, 40, 50, 60, 70], { halfLifeMatches: 1000, shrinkMatches: 0 })!;
    expect(r.low).toBeLessThan(r.high);
  });
  it('share of the last 5 franchise matches', () => {
    expect(chanceOfPlaying([true, true, false, true, true, true, false])).toBeCloseTo(0.6);
    expect(chanceOfPlaying([])).toBeNull();
  });
});

describe('backtest', () => {
  // Player A is consistently 100, player B 20, and C 60 then switches to 0 in the new season.
  function rows(): BacktestRow[] {
    const out: BacktestRow[] = [];
    for (let y = 2022; y <= 2024; y++) {
      for (let m = 0; m < 10; m++) {
        const startingAt = new Date(Date.UTC(y, 3, 1 + m)).toISOString();
        const fixtureId = `${y}-${m}`;
        out.push({ playerId: 'A', fixtureId, startingAt, year: y, points: 100, position: 'BAT' });
        out.push({ playerId: 'B', fixtureId, startingAt, year: y, points: 20, position: 'BWL' });
        out.push({ playerId: 'C', fixtureId, startingAt, year: y, points: y === 2024 ? 0 : 60, position: 'ALL' });
      }
    }
    return out;
  }
  it('only uses earlier matches and scores only the evaluation years', () => {
    const r = backtest(rows(), [2024], { halfLifeMatches: 3, shrinkMatches: 0 });
    expect(r.predictions).toBe(30);
    expect(r.perYear.map((y) => y.year)).toEqual([2024]);
    // A and B are predicted exactly by both; the difference is C's switch.
    expect(r.modelMae).toBeGreaterThan(0);
  });
  it('recency weighting adapts faster than the season average after a change', () => {
    const fast = backtest(rows(), [2024], { halfLifeMatches: 1, shrinkMatches: 0 });
    const slow = backtest(rows(), [2024], { halfLifeMatches: 1000, shrinkMatches: 0 });
    expect(fast.modelMae).toBeLessThan(slow.modelMae);
  });
  it('tune returns the best grid point', () => {
    const { best, results } = tune(rows(), [2024], { halfLifeMatches: [1, 1000], shrinkMatches: [0] });
    expect(best.halfLifeMatches).toBe(1);
    expect(results).toHaveLength(2);
  });
});
