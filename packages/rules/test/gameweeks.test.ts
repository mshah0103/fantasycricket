import { describe, it, expect } from 'vitest';
import { buildGameweeks, gameweekForStart, endOfIstDay, type ScheduleFixture } from '../src/index';

/** n league fixtures, two a day (10:00 and 14:00 UTC) from 2027-03-20. */
function season(n: number): ScheduleFixture[] {
  const out: ScheduleFixture[] = [];
  for (let i = 0; i < n; i++) {
    const day = Math.floor(i / 2);
    const d = new Date(Date.UTC(2027, 2, 20 + day, i % 2 === 0 ? 10 : 14));
    out.push({ fixtureId: `f${i + 1}`, matchNumber: i + 1, startingAt: d.toISOString() });
  }
  return out;
}

describe('endOfIstDay', () => {
  it('is 23:59 IST on the IST date', () => {
    expect(endOfIstDay('2027-03-20T10:00:00.000Z')).toBe('2027-03-20T18:29:00.000Z');
    // 20:00 UTC is 01:30 IST the next day
    expect(endOfIstDay('2027-03-20T20:00:00Z')).toBe('2027-03-21T18:29:00.000Z');
  });
});

describe('buildGameweeks', () => {
  it('makes 14 gameweeks of 5 for 70 fixtures', () => {
    const gws = buildGameweeks(season(70), 5);
    expect(gws).toHaveLength(14);
    expect(gws.map((g) => g.fixtureIds.length)).toEqual(Array(14).fill(5));
    expect(gws[0]!.fixtureIds).toEqual(['f1', 'f2', 'f3', 'f4', 'f5']);
    expect(gws[0]!.windowStart).toBe('2027-03-20T10:00:00.000Z');
    // GW2 starts with match 6 = day 2 14:00
    expect(gws[0]!.windowEnd).toBe('2027-03-22T14:00:00.000Z');
    expect(gws[1]!.windowStart).toBe(gws[0]!.windowEnd);
    // match 70 = day 34 14:00 UTC = 2027-04-23 19:30 IST
    expect(gws[13]!.windowEnd).toBe('2027-04-23T18:29:00.000Z');
  });
  it('excludes playoff fixtures and groups by match number, not input order', () => {
    const fx = season(10).reverse();
    fx.push({ fixtureId: 'q1', matchNumber: null, startingAt: '2027-05-01T14:00:00.000Z' });
    const gws = buildGameweeks(fx, 5);
    expect(gws).toHaveLength(2);
    expect(gws[0]!.fixtureIds).toEqual(['f1', 'f2', 'f3', 'f4', 'f5']);
    expect(gws.flatMap((g) => g.fixtureIds)).not.toContain('q1');
  });
  it('uses the earliest start in a gameweek as its window start', () => {
    const fx = season(10);
    fx[0] = { ...fx[0]!, startingAt: '2027-03-21T10:00:00.000Z' }; // match 1 moved after match 2
    const gws = buildGameweeks(fx, 5);
    expect(gws[0]!.windowStart).toBe('2027-03-20T14:00:00.000Z');
  });
  it('supports other gameweek sizes', () => {
    const gws = buildGameweeks(season(70), 6);
    expect(gws).toHaveLength(12);
    expect(gws[11]!.fixtureIds).toHaveLength(4);
  });
  it('returns no gameweeks for no league fixtures', () => {
    expect(buildGameweeks([], 5)).toEqual([]);
  });
  it('rejects duplicate match numbers and bad sizes', () => {
    const fx = season(5);
    fx.push({ fixtureId: 'dup', matchNumber: 3, startingAt: fx[2]!.startingAt });
    expect(() => buildGameweeks(fx, 5)).toThrow(/duplicate match number 3/);
    expect(() => buildGameweeks(season(5), 0)).toThrow(RangeError);
  });
});

describe('gameweekForStart', () => {
  const gws = buildGameweeks(season(70), 5);
  it('finds the window containing a start time (start inclusive, end exclusive)', () => {
    expect(gameweekForStart(gws, gws[0]!.windowStart)).toBe(1);
    expect(gameweekForStart(gws, gws[1]!.windowStart)).toBe(2);
    expect(gameweekForStart(gws, '2027-03-21T12:00:00.000Z')).toBe(1);
  });
  it('includes the last window end and returns null outside the season', () => {
    expect(gameweekForStart(gws, gws[13]!.windowEnd)).toBe(14);
    expect(gameweekForStart(gws, '2027-04-23T18:30:00.000Z')).toBeNull();
    expect(gameweekForStart(gws, '2027-03-01T00:00:00.000Z')).toBeNull();
  });
});
