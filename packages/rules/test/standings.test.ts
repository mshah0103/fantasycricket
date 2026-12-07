import { describe, it, expect } from 'vitest';
import { computeStandings } from '../src/index';

describe('standings', () => {
  it('orders by win% (tie = half), then PF, then head-to-head, then the commissioner', () => {
    const r = computeStandings([1, 2, 3, 4], [
      { homeTeamId: 1, awayTeamId: 2, homePoints: 100, awayPoints: 90 },
      { homeTeamId: 3, awayTeamId: 4, homePoints: 80, awayPoints: 80 },
      { homeTeamId: 2, awayTeamId: 3, homePoints: 120, awayPoints: 70 },
      { homeTeamId: 4, awayTeamId: 1, homePoints: 50, awayPoints: 60 },
    ]);
    expect(r.map((x) => [x.teamId, x.wins, x.losses, x.ties])).toEqual([[1, 2, 0, 0], [2, 1, 1, 0], [3, 0, 1, 1], [4, 0, 1, 1]]);
    expect(r[2]!.winPct).toBe(0.25);
    // 3 and 4 have equal win% ; PF 150 vs 130 decides
    expect(r[2]!.pointsFor).toBe(150);
  });
  it('uses head-to-head, then the manual order, for teams equal on win% and PF', () => {
    const r = computeStandings([1, 2, 3], [
      { homeTeamId: 1, awayTeamId: 2, homePoints: 50, awayPoints: 100 }, // 2 beats 1
      { homeTeamId: 2, awayTeamId: 3, homePoints: 50, awayPoints: 100 },
      { homeTeamId: 3, awayTeamId: 1, homePoints: 50, awayPoints: 100 },
    ]);
    // every team 1-1 with PF 150: a three-way h2h tie (each 1 win), so manual order (team id) decides
    expect(r.map((x) => x.teamId)).toEqual([1, 2, 3]);
    expect(computeStandings([1, 2, 3], [
      { homeTeamId: 1, awayTeamId: 2, homePoints: 50, awayPoints: 100 },
      { homeTeamId: 2, awayTeamId: 3, homePoints: 50, awayPoints: 100 },
      { homeTeamId: 3, awayTeamId: 1, homePoints: 50, awayPoints: 100 },
    ], [3, 1, 2]).map((x) => x.teamId)).toEqual([3, 1, 2]);
    const two = computeStandings([1, 2, 3, 4], [
      { homeTeamId: 1, awayTeamId: 2, homePoints: 60, awayPoints: 100 },
      { homeTeamId: 3, awayTeamId: 4, homePoints: 100, awayPoints: 70 },
      { homeTeamId: 1, awayTeamId: 3, homePoints: 100, awayPoints: 50 },
      { homeTeamId: 2, awayTeamId: 4, homePoints: 60, awayPoints: 100 },
    ]);
    // 1 and 2: 1-1, PF 160 each; 2 beat 1 head-to-head
    const order = two.map((x) => x.teamId);
    expect(order.indexOf(2)).toBeLessThan(order.indexOf(1));
  });
});
