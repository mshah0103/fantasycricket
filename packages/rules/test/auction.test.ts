import { describe, it, expect } from 'vitest';
import {
  AuctionError, bid, createAuction, currentNominator, editSale, maxBid, nominate, pause, resume, setTimers, start,
  teamTotals, tick, undoLastSale, type AuctionState,
} from '../src/index';

const T0 = '2027-03-01T00:00:00.000Z';
const at = (s: number) => new Date(Date.parse(T0) + s * 1000).toISOString();
const none = () => null;

function begin(order = [1, 2, 3]) {
  return start(createAuction(order), T0);
}

/** Sells player `p` to `team` for `price`, nominated by whoever is up. */
function sell(s: AuctionState, p: number, team: number, price: number, now: number): AuctionState {
  const nom = currentNominator(s)!;
  s = nominate(s, nom, p, 1, at(now));
  if (team !== nom || price !== 1) s = bid(s, team === nom ? (s.order.find((t) => t !== nom)!) : team, team === nom ? price - 1 : price, at(now + 1));
  if (team === nom && price !== 1) s = bid(s, team, price, at(now + 2));
  return tick(s, at(now + 100), none);
}

describe('auction basics', () => {
  it('nominates in order, resets the bid clock on every bid, and sells at the deadline', () => {
    let s = begin();
    expect(s.status).toBe('nominating');
    expect(currentNominator(s)).toBe(1);
    expect(() => nominate(s, 2, 10, 1, at(1))).toThrow(AuctionError);
    s = nominate(s, 1, 10, 3, at(1));
    expect(s.lot).toMatchObject({ highBid: 3, highTeamId: 1, deadline: at(16) });
    s = bid(s, 2, 4, at(10));
    expect(s.lot!.deadline).toBe(at(25));
    expect(() => bid(s, 2, 5, at(11))).toThrow(/already have the high bid/);
    expect(() => bid(s, 3, 4, at(11))).toThrow(/more than 4M/);
    expect(tick(s, at(24), none)).toBe(s);
    s = tick(s, at(25), none);
    expect(s.sales).toEqual([expect.objectContaining({ playerId: 10, teamId: 2, price: 4, nominatorTeamId: 1 })]);
    expect(currentNominator(s)).toBe(2);
    expect(s.nominationDeadline).toBe(at(85));
  });

  it('rejects bids after the deadline even before the tick', () => {
    let s = nominate(begin(), 1, 10, 1, at(0));
    expect(() => bid(s, 2, 2, at(15))).toThrow(/closed/);
  });

  it('computes the maximum bid from remaining budget and open spots', () => {
    let s = begin();
    expect(maxBid(s, 1)).toBe(200 - 11);
    s = sell(s, 10, 1, 150, 0);
    expect(teamTotals(s, 1)).toEqual({ spent: 150, count: 1 });
    expect(maxBid(s, 1)).toBe(50 - 10);
    s = nominate(s, currentNominator(s)!, 11, 1, at(200));
    expect(() => bid(s, 1, 41, at(201))).toThrow(/maximum bid is 40M/);
  });

  it('auto-nominates at the minimum bid when the nomination clock runs out', () => {
    let s = begin();
    s = tick(s, at(60), () => 99);
    expect(s.status).toBe('bidding');
    expect(s.lot).toMatchObject({ playerId: 99, highBid: 1, highTeamId: 1, auto: true });
    // no player left to auto-pick: pause instead of stalling
    expect(tick(begin(), at(60), none).status).toBe('paused');
  });

  it('skips full rosters and completes when every roster is full', () => {
    let s = start(createAuction([1, 2, 3], { budget: 200, rosterSize: 1, minBid: 1, nominationSeconds: 60, bidSeconds: 15 }), T0);
    // team 1 nominates and team 3 outbids: team 3 is full, so after team 2's turn team 3 is skipped
    s = nominate(s, 1, 10, 1, at(0));
    s = bid(s, 3, 2, at(1));
    s = tick(s, at(100), none);
    expect(currentNominator(s)).toBe(2);
    s = tick(nominate(s, 2, 11, 1, at(101)), at(200), none);
    expect(currentNominator(s)).toBe(1); // 3 is full
    s = tick(nominate(s, 1, 12, 1, at(201)), at(300), none);
    expect(s.status).toBe('complete');
    expect(s.completedAt).toBe(at(300));
  });

  it('never sells a player twice', () => {
    let s = sell(begin(), 10, 1, 1, 0);
    expect(() => nominate(s, currentNominator(s)!, 10, 1, at(200))).toThrow(/already been sold/);
  });
});

describe('commissioner controls', () => {
  it('pause keeps the remaining clock and resume restores it (at least 5 seconds)', () => {
    let s = nominate(begin(), 1, 10, 1, at(0)); // deadline at(15)
    s = pause(s, at(5));
    expect(s.paused).toEqual({ from: 'bidding', remainingMs: 10000 });
    expect(tick(s, at(500), none)).toBe(s);
    expect(() => bid(s, 2, 2, at(6))).toThrow(AuctionError);
    s = resume(s, at(100));
    expect(s.lot!.deadline).toBe(at(110));
    s = pause(s, at(109));
    expect(resume(s, at(200)).lot!.deadline).toBe(at(205));
  });

  it('timer changes apply from the next clock reset', () => {
    let s = setTimers(begin(), 30, 10);
    expect(s.nominationDeadline).toBe(at(60));
    s = nominate(s, 1, 10, 1, at(1));
    expect(s.lot!.deadline).toBe(at(11));
    expect(() => setTimers(s, 1, 10)).toThrow(AuctionError);
  });

  it('undo returns the player and lets the same team nominate again', () => {
    let s = sell(begin(), 10, 2, 5, 0);
    expect(() => undoLastSale(nominate(s, 2, 11, 1, at(200)), at(201))).toThrow(/current lot/);
    s = undoLastSale(s, at(200));
    expect(s.sales).toHaveLength(0);
    expect(currentNominator(s)).toBe(1);
    s = nominate(s, 1, 10, 1, at(201)); // player 10 is available again
    expect(s.lot!.playerId).toBe(10);
  });

  it('edits a sale within budget and roster limits', () => {
    let s = sell(begin(), 10, 2, 5, 0);
    s = editSale(s, 1, { teamId: 3, price: 7 });
    expect(teamTotals(s, 3)).toEqual({ spent: 7, count: 1 });
    expect(teamTotals(s, 2)).toEqual({ spent: 0, count: 0 });
    expect(() => editSale(s, 1, { price: 201 })).toThrow(/over budget/);
    expect(() => editSale(s, 9, { price: 2 })).toThrow(/No sale/);
  });
});
