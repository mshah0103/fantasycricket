/**
 * The auction draft (spec §8) as a pure state machine. The realtime server owns the clock and calls these
 * functions one at a time; every function returns a new state or throws an AuctionError. Money is in whole
 * millions ("M"); times are UTC ISO strings.
 */
export interface AuctionConfig {
  budget: number; // 200
  rosterSize: number; // 12
  minBid: number; // 1
  nominationSeconds: number; // 60
  bidSeconds: number; // 15
}

export const DEFAULT_AUCTION_CONFIG: AuctionConfig = { budget: 200, rosterSize: 12, minBid: 1, nominationSeconds: 60, bidSeconds: 15 };

export interface Sale {
  lot: number;
  playerId: number;
  teamId: number;
  price: number;
  nominatorTeamId: number;
  at: string;
  auto: boolean; // auto-nominated after the nomination timer expired
}

export interface Lot {
  lot: number;
  playerId: number;
  nominatorTeamId: number;
  highBid: number;
  highTeamId: number;
  bids: number;
  deadline: string;
  auto: boolean;
}

export type AuctionStatus = 'not_started' | 'nominating' | 'bidding' | 'paused' | 'complete';

export interface AuctionState {
  status: AuctionStatus;
  config: AuctionConfig;
  /** Nomination order (team ids), randomized by the commissioner before the draft. */
  order: number[];
  /** Index into `order` of the team that nominates next (or is nominating). */
  nominator: number;
  nominationDeadline: string | null;
  lot: Lot | null;
  sales: Sale[];
  nextLot: number;
  /** While paused: what was running and how much of its clock was left. */
  paused: { from: 'nominating' | 'bidding'; remainingMs: number } | null;
  completedAt: string | null;
}

export class AuctionError extends Error {
  override name = 'AuctionError';
}

const ms = (iso: string) => new Date(iso).getTime();
const plus = (now: string, seconds: number) => new Date(ms(now) + seconds * 1000).toISOString();
const fail = (msg: string): never => {
  throw new AuctionError(msg);
};

export function createAuction(order: number[], config: AuctionConfig = DEFAULT_AUCTION_CONFIG): AuctionState {
  if (order.length < 2) fail('An auction needs at least two teams');
  if (new Set(order).size !== order.length) fail('Nomination order has a team twice');
  return { status: 'not_started', config, order: [...order], nominator: 0, nominationDeadline: null, lot: null, sales: [], nextLot: 1, paused: null, completedAt: null };
}

export function teamTotals(s: AuctionState, teamId: number): { spent: number; count: number } {
  let spent = 0;
  let count = 0;
  for (const x of s.sales) if (x.teamId === teamId) {
    spent += x.price;
    count++;
  }
  return { spent, count };
}

/** Spec §8: remaining budget − minimum bid × (open roster spots − 1). Below the minimum bid = can't bid. */
export function maxBid(s: AuctionState, teamId: number): number {
  const { spent, count } = teamTotals(s, teamId);
  const open = s.config.rosterSize - count;
  if (open <= 0) return 0;
  return s.config.budget - spent - s.config.minBid * (open - 1);
}

export const isFull = (s: AuctionState, teamId: number) => teamTotals(s, teamId).count >= s.config.rosterSize;
export const soldPlayerIds = (s: AuctionState) => new Set(s.sales.map((x) => x.playerId));

/** The next nominator at or after index `from` whose roster isn't full, or null when every roster is full. */
function nextNominator(s: AuctionState, from: number): number | null {
  for (let k = 0; k < s.order.length; k++) {
    const i = (from + k) % s.order.length;
    if (!isFull(s, s.order[i]!)) return i;
  }
  return null;
}

function toNomination(s: AuctionState, from: number, now: string): AuctionState {
  const i = nextNominator(s, from);
  if (i === null) return { ...s, status: 'complete', lot: null, nominationDeadline: null, paused: null, completedAt: now };
  return { ...s, status: 'nominating', nominator: i, lot: null, nominationDeadline: plus(now, s.config.nominationSeconds) };
}

export function currentNominator(s: AuctionState): number | null {
  return s.status === 'nominating' || (s.status === 'paused' && s.paused?.from === 'nominating') ? s.order[s.nominator]! : null;
}

export function start(s: AuctionState, now: string): AuctionState {
  if (s.status !== 'not_started') fail('The auction has already started');
  return toNomination(s, 0, now);
}

export function nominate(s: AuctionState, teamId: number, playerId: number, openingBid: number, now: string, auto = false): AuctionState {
  if (s.status !== 'nominating') fail('Not waiting for a nomination');
  if (s.order[s.nominator] !== teamId) fail("It isn't your turn to nominate");
  if (soldPlayerIds(s).has(playerId)) fail('That player has already been sold');
  checkBid(s, teamId, openingBid);
  const lot: Lot = { lot: s.nextLot, playerId, nominatorTeamId: teamId, highBid: openingBid, highTeamId: teamId, bids: 0, deadline: plus(now, s.config.bidSeconds), auto };
  return { ...s, status: 'bidding', lot, nextLot: s.nextLot + 1, nominationDeadline: null };
}

function checkBid(s: AuctionState, teamId: number, amount: number) {
  if (!Number.isInteger(amount)) fail('Bids are whole millions');
  if (amount < s.config.minBid) fail(`The minimum bid is ${s.config.minBid}M`);
  if (isFull(s, teamId)) fail('Your roster is full');
  const max = maxBid(s, teamId);
  if (amount > max) fail(`Your maximum bid is ${max}M`);
}

export function bid(s: AuctionState, teamId: number, amount: number, now: string): AuctionState {
  if (s.status !== 'bidding' || !s.lot) fail('No player is up for bidding');
  const lot = s.lot!;
  if (ms(now) >= ms(lot.deadline)) fail('Bidding on this player has closed');
  if (amount <= lot.highBid) fail(`Bid more than ${lot.highBid}M`);
  if (teamId === lot.highTeamId) fail('You already have the high bid');
  if (!s.order.includes(teamId)) fail('Not a team in this auction');
  checkBid(s, teamId, amount);
  // Spec §8: the bid timer resets to its full length after every bid.
  return { ...s, lot: { ...lot, highBid: amount, highTeamId: teamId, bids: lot.bids + 1, deadline: plus(now, s.config.bidSeconds) } };
}

/**
 * Advances the clock. A bidding lot past its deadline is sold to the high bidder; a nomination past its deadline
 * is auto-nominated at the minimum bid with `autoPickPlayerId` (the server picks the available player with the
 * most fantasy points last season). Returns the same object when nothing is due.
 */
export function tick(s: AuctionState, now: string, autoPickPlayerId: () => number | null): AuctionState {
  if (s.status === 'bidding' && s.lot && ms(now) >= ms(s.lot.deadline)) {
    const lot = s.lot;
    const sale: Sale = { lot: lot.lot, playerId: lot.playerId, teamId: lot.highTeamId, price: lot.highBid, nominatorTeamId: lot.nominatorTeamId, at: lot.deadline, auto: lot.auto };
    const sold = { ...s, sales: [...s.sales, sale], lot: null };
    return toNomination(sold, (s.order.indexOf(lot.nominatorTeamId) + 1) % s.order.length, now);
  }
  if (s.status === 'nominating' && s.nominationDeadline && ms(now) >= ms(s.nominationDeadline)) {
    const pick = autoPickPlayerId();
    if (pick === null) return { ...s, status: 'paused', paused: { from: 'nominating', remainingMs: s.config.nominationSeconds * 1000 }, nominationDeadline: null };
    return nominate(s, s.order[s.nominator]!, pick, s.config.minBid, now, true);
  }
  return s;
}

/** When the clock next needs a tick, or null. */
export function nextDeadline(s: AuctionState): string | null {
  return s.status === 'bidding' ? (s.lot?.deadline ?? null) : s.status === 'nominating' ? s.nominationDeadline : null;
}

export function pause(s: AuctionState, now: string): AuctionState {
  if (s.status !== 'nominating' && s.status !== 'bidding') fail('Nothing to pause');
  const deadline = nextDeadline(s)!;
  return { ...s, status: 'paused', paused: { from: s.status as 'nominating' | 'bidding', remainingMs: Math.max(0, ms(deadline) - ms(now)) } };
}

export function resume(s: AuctionState, now: string): AuctionState {
  if (s.status !== 'paused' || !s.paused) fail('The auction is not paused');
  const p = s.paused!;
  // A resumed clock never has less than 5 seconds, so nobody loses a player to a resume.
  const deadline = new Date(ms(now) + Math.max(p.remainingMs, 5000)).toISOString();
  if (p.from === 'bidding' && s.lot) return { ...s, status: 'bidding', paused: null, lot: { ...s.lot, deadline } };
  return { ...s, status: 'nominating', paused: null, nominationDeadline: deadline };
}

export function setTimers(s: AuctionState, nominationSeconds: number, bidSeconds: number): AuctionState {
  for (const v of [nominationSeconds, bidSeconds]) if (!Number.isInteger(v) || v < 5 || v > 600) fail('Timers are 5 to 600 seconds');
  // Applies from the next clock reset; the running clock is left alone.
  return { ...s, config: { ...s.config, nominationSeconds, bidSeconds } };
}

/** Undo the last sale (spec §8). Only between lots or while paused between lots; its nominator nominates again. */
export function undoLastSale(s: AuctionState, now: string): AuctionState {
  if (s.lot) fail('Finish or pause the current lot first');
  const last = s.sales.at(-1);
  if (!last) fail('Nothing has been sold');
  const sales = s.sales.slice(0, -1);
  const i = s.order.indexOf(last!.nominatorTeamId);
  if (s.status === 'paused') return { ...s, sales, nominator: i, paused: { from: 'nominating', remainingMs: s.config.nominationSeconds * 1000 } };
  return { ...s, sales, completedAt: null, status: 'nominating', nominator: i, nominationDeadline: plus(now, s.config.nominationSeconds) };
}

/** Edit a completed sale's player, team or price (spec §8). Budgets and roster sizes must stay legal. */
export function editSale(s: AuctionState, lot: number, patch: { playerId?: number; teamId?: number; price?: number }): AuctionState {
  const idx = s.sales.findIndex((x) => x.lot === lot);
  if (idx < 0) fail(`No sale for lot ${lot}`);
  const old = s.sales[idx]!;
  const next: Sale = { ...old, ...patch };
  if (!s.order.includes(next.teamId)) fail('Not a team in this auction');
  if (!Number.isInteger(next.price) || next.price < s.config.minBid) fail(`Prices are whole millions of at least ${s.config.minBid}M`);
  if (next.playerId !== old.playerId && (soldPlayerIds(s).has(next.playerId) || s.lot?.playerId === next.playerId)) fail('That player is already sold or on the block');
  const sales = s.sales.map((x, i) => (i === idx ? next : x));
  const edited = { ...s, sales };
  for (const t of new Set([old.teamId, next.teamId])) {
    const { spent, count } = teamTotals(edited, t);
    if (count > s.config.rosterSize) fail('That would put a team over 12 players');
    if (spent > s.config.budget) fail('That would put a team over budget');
  }
  return edited;
}
