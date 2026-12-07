import { describe, it, expect } from 'vitest';
import { finalPairing, playoffWinner, quarterfinals, semifinals } from '../src/index';

const seeds = [10, 20, 30, 40, 50, 60]; // team 10 is #1 … team 60 is #6

describe('playoffs', () => {
  it('pairs 3v6 and 4v5, then reseeds', () => {
    expect(quarterfinals(seeds)).toEqual([{ home: 30, away: 60 }, { home: 40, away: 50 }]);
    // #6 and #4 win: #1 plays #6, #2 plays #4
    expect(semifinals(seeds, [60, 40])).toEqual([{ home: 10, away: 60 }, { home: 20, away: 40 }]);
    // #3 and #5 win: #1 plays #5
    expect(semifinals(seeds, [30, 50])).toEqual([{ home: 10, away: 50 }, { home: 20, away: 30 }]);
    expect(finalPairing(seeds, [40, 10])).toEqual({ home: 10, away: 40 });
    expect(() => quarterfinals([1, 2, 3])).toThrow();
  });
  it('breaks a tie on regular-season PF, then seed', () => {
    const m = { homeTeamId: 30, awayTeamId: 60, homePoints: 100, awayPoints: 100 };
    expect(playoffWinner({ ...m, awayPoints: 101 }, seeds, new Map())).toBe(60);
    expect(playoffWinner(m, seeds, new Map([[30, 500], [60, 600]]))).toBe(60);
    expect(playoffWinner(m, seeds, new Map([[30, 600], [60, 600]]))).toBe(30);
  });
});
