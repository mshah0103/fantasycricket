import { describe, it, expect } from 'vitest';
import { orderClaims, tradeEarliestRun, waiverClearsAt, waiverPriority } from '../src/index';

describe('waivers', () => {
  it('clears at the first 03:00 ET run at least 12 hours later', () => {
    expect(waiverClearsAt({ draftCompletedAt: null, firstSeenAt: null, lastDroppedAt: null })).toBeNull();
    // draft ends 2027-03-01 20:00 EST (01:00Z next day) → +12h = 13:00Z Mar 2 → next 03:00 EST = 08:00Z Mar 3
    expect(waiverClearsAt({ draftCompletedAt: '2027-03-02T01:00:00Z', firstSeenAt: '2027-01-01T00:00:00Z', lastDroppedAt: null })!.toISOString()).toBe('2027-03-03T08:00:00.000Z');
    // dropped at 18:00Z Apr 10 (EDT) → +12h = 06:00Z Apr 11 → 07:00Z Apr 11
    expect(waiverClearsAt({ draftCompletedAt: '2027-03-02T01:00:00Z', firstSeenAt: null, lastDroppedAt: '2027-04-10T18:00:00Z' })!.toISOString()).toBe('2027-04-11T07:00:00.000Z');
    expect(tradeEarliestRun('2027-04-10T20:00:00Z').toISOString()).toBe('2027-04-12T07:00:00.000Z');
  });
  it('gives priority to the worst record, then lowest PF, else the draft order', () => {
    expect(waiverPriority([3, 1, 2], [])).toEqual([3, 1, 2]);
    expect(waiverPriority([3, 1, 2], [
      { teamId: 1, winPct: 0.5, pointsFor: 100, games: 2 },
      { teamId: 2, winPct: 0.5, pointsFor: 90, games: 2 },
      { teamId: 3, winPct: 1, pointsFor: 50, games: 2 },
    ])).toEqual([2, 1, 3]);
  });
  it('orders claims by bid, then priority, then age', () => {
    const c = (id: number, teamId: number, bid: number, createdAt = '2027-04-01T00:00:00Z') => ({ id, teamId, bid, createdAt });
    expect(orderClaims([c(1, 1, 5), c(2, 2, 9), c(3, 3, 5), c(4, 1, 5, '2027-03-31T00:00:00Z')], [3, 1, 2]).map((x) => x.id)).toEqual([2, 3, 4, 1]);
  });
});
