import { describe, expect, it } from 'vitest';
import { scorePlayerMatch } from '@fc/scoring';
import { pickXI, progressAfter, simulateMatch, statsAfter, statusAfter, type SimPlayer } from '../src/sim';

const POS = ['WK', 'WK', 'BAT', 'BAT', 'BAT', 'BAT', 'BAT', 'BAT', 'ALL', 'ALL', 'ALL', 'ALL', 'BWL', 'BWL', 'BWL', 'BWL', 'BWL', 'BWL'] as const;
const squad = (t: string): SimPlayer[] => POS.map((position, i) => ({ smId: `${t}-${i}`, position }));
const match = (id: string) => simulateMatch(id, { teamSmId: 'A', xi: pickXI(squad('A'), 1) }, { teamSmId: 'B', xi: pickXI(squad('B'), 2) });

describe('demo match simulator', () => {
  it('picks a balanced XI', () => {
    const xi = pickXI(squad('A'), 7);
    expect(xi).toHaveLength(11);
    expect(xi.filter((p) => p.position === 'WK')).toHaveLength(1);
    expect(xi.filter((p) => p.position === 'BWL')).toHaveLength(4);
  });

  it('is deterministic in the fixture id', () => {
    expect(match('f1')).toEqual(match('f1'));
    expect(match('f1').deliveries).not.toEqual(match('f2').deliveries);
  });

  it('plays a plausible T20: at most 20 overs and 10 wickets an innings, the chase stops when won', () => {
    for (const id of ['a', 'b', 'c', 'd', 'e']) {
      const m = match(id);
      for (const inn of [1, 2]) {
        const ds = m.deliveries.filter((d) => d.innings === inn);
        expect(ds.filter((d) => d.extra === null).length).toBeLessThanOrEqual(120);
        expect(ds.filter((d) => d.wicket).length).toBeLessThanOrEqual(10);
      }
      const runs = (inn: number) => m.deliveries.filter((d) => d.innings === inn).reduce((n, d) => n + d.runs + d.extraRuns, 0);
      expect(runs(1)).toBeGreaterThan(60);
      if (runs(2) > runs(1)) expect(runs(2) - runs(1)).toBeLessThanOrEqual(6);
    }
  });

  it('scores only grow as the match goes on, like a live scorecard', () => {
    const m = match('live');
    const at = (k: number) => statsAfter(m, k).map((s) => scorePlayerMatch(s).components.filter((c) => c.code === 'bat_runs' || c.code === 'bowl_wickets').reduce((n, c) => n + c.quantity, 0));
    const early = at(60);
    const late = at(m.deliveries.length);
    early.forEach((v, i) => expect(late[i]).toBeGreaterThanOrEqual(v));
    expect(statusAfter(m, 10)).toBe('1st Innings');
    expect(statusAfter(m, m.deliveries.length)).toBe('Finished');
    expect(progressAfter(m, m.deliveries.length)).toBe(1);
    expect(progressAfter(m, 30)).toBeLessThan(0.15);
  });

  it('feeds the real scoring rules: every XI player has a line', () => {
    const stats = statsAfter(match('x'), 9999);
    expect(stats).toHaveLength(22);
    expect(stats.some((s) => scorePlayerMatch(s).totalHalfPoints > 40)).toBe(true);
  });
});
