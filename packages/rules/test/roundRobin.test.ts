import { describe, it, expect } from 'vitest';
import { roundRobin, seededShuffle, mulberry32 } from '../src/index';

const teams = Array.from({ length: 12 }, (_, i) => `t${i + 1}`);
const key = (a: string, b: string) => [a, b].sort().join('-');

describe('seededShuffle', () => {
  it('is a deterministic permutation that does not mutate its input', () => {
    const input = [...teams];
    const a = seededShuffle(input, 42);
    expect(input).toEqual(teams);
    expect([...a].sort()).toEqual([...teams].sort());
    expect(seededShuffle(input, 42)).toEqual(a);
    expect(seededShuffle(input, 43)).not.toEqual(a);
  });
  it('mulberry32 yields values in [0, 1)', () => {
    const r = mulberry32(7);
    for (let i = 0; i < 1000; i++) {
      const v = r();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});

describe('roundRobin', () => {
  const rounds = roundRobin(teams, 2027);

  it('has 11 rounds of 6 matchups for 12 teams', () => {
    expect(rounds).toHaveLength(11);
    for (const r of rounds) expect(r).toHaveLength(6);
  });
  it('pairs every two teams exactly once', () => {
    const seen = new Map<string, number>();
    for (const r of rounds) for (const [a, b] of r) seen.set(key(a, b), (seen.get(key(a, b)) ?? 0) + 1);
    expect(seen.size).toBe(66);
    expect([...seen.values()].every((n) => n === 1)).toBe(true);
  });
  it('has every team exactly once per round', () => {
    for (const r of rounds) expect(r.flat().sort()).toEqual([...teams].sort());
  });
  it('is deterministic for a seed and varies across seeds', () => {
    expect(roundRobin(teams, 2027)).toEqual(rounds);
    expect(roundRobin(teams, 1)).not.toEqual(roundRobin(teams, 2));
  });
  it('rejects odd or tiny team counts', () => {
    expect(() => roundRobin(teams.slice(0, 11), 1)).toThrow(RangeError);
    expect(() => roundRobin(['a'], 1)).toThrow(RangeError);
  });
  it('works for 2 teams', () => {
    expect(roundRobin(['a', 'b'], 1)).toHaveLength(1);
  });
});
