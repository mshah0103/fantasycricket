import { describe, it, expect } from 'vitest';
import { playerDistribution, winProbability, type SimTeam } from '../src/index';

const team = (banked: number, histories: number[][]): SimTeam => ({
  banked,
  starters: histories.map((h) => ({ dist: playerDistribution(h, [20, 40, 60]), remaining: [{ chance: 0.9, scale: 1 }] })),
});

describe('win probability', () => {
  it('is 100/0 for the leader when nothing is left to play', () => {
    const p = winProbability({ banked: 101, starters: [] }, { banked: 100, starters: [] });
    expect(p).toEqual({ home: 1, away: 0, tie: 0 });
  });
  it('is about 50/50 for identical lineups', () => {
    const h = [[40, 60, 10, 90, 30, 55, 70, 20, 45, 65, 35]];
    const p = winProbability(team(0, h), team(0, h), { runs: 20_000 });
    expect(Math.abs(p.home - p.away)).toBeLessThan(0.03);
  });
  it('is reproducible for the same seed and moves with the inputs', () => {
    const a = team(50, [[40, 60, 80], [10, 20]]);
    const b = team(0, [[100, 120], [30]]);
    expect(winProbability(a, b, { seed: 7 })).toEqual(winProbability(a, b, { seed: 7 }));
    const behind = winProbability(team(0, [[50]]), team(200, [[50]]));
    expect(behind.home).toBeLessThan(0.05);
  });
  it('blends a short history with the position', () => {
    const d = playerDistribution([100], [0, 0, 0, 0]);
    // own history carries 1/10 of the weight
    const total = d.cumulative.at(-1)!;
    expect(d.cumulative[0]! / total).toBeCloseTo(0.1);
    expect(playerDistribution([], []).values).toEqual([0]);
  });
  it('scales a match in progress', () => {
    const t = (scale: number): SimTeam => ({ banked: 0, starters: [{ dist: playerDistribution(Array(12).fill(100), []), remaining: [{ chance: 1, scale }] }] });
    expect(winProbability(t(0.5), { banked: 49, starters: [] }).home).toBe(1);
    expect(winProbability(t(0.5), { banked: 51, starters: [] }).home).toBe(0);
  });
});
