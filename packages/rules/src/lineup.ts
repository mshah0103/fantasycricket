import type { Position } from './positions';

/** Spec §7.1 roster slots. Starters: WK 1, BAT 2, ALL 1, BWL 2, FLEX 2. Bench 4. */
export type Slot = 'WK' | 'BAT' | 'ALL' | 'BWL' | 'FLEX' | 'BENCH';
export const SLOT_COUNTS: Record<Slot, number> = { WK: 1, BAT: 2, ALL: 1, BWL: 2, FLEX: 2, BENCH: 4 };
export const STARTER_SLOTS: readonly Slot[] = ['WK', 'BAT', 'BAT', 'ALL', 'BWL', 'BWL', 'FLEX', 'FLEX'];
export const ROSTER_MAX = 12;

const ELIGIBLE: Record<Slot, readonly (Position | null)[]> = {
  WK: ['WK'],
  BAT: ['BAT', 'WK'],
  ALL: ['ALL'],
  BWL: ['BWL'],
  FLEX: ['WK', 'BAT', 'ALL', 'BWL', null],
  BENCH: ['WK', 'BAT', 'ALL', 'BWL', null],
};

export function eligible(slot: Slot, position: Position | null): boolean {
  return ELIGIBLE[slot].includes(position);
}

export const isStarter = (slot: Slot) => slot !== 'BENCH';

/** One lineup entry. `index` orders entries within a slot type (0-based). */
export interface LineupEntry {
  playerId: number;
  slot: Slot;
  index: number;
}

export interface LineupPlayer {
  playerId: number;
  position: Position | null;
  locked: boolean;
}

export class LineupError extends Error {
  override name = 'LineupError';
}

/** Checks slot counts, eligibility and duplicates. Empty starting slots are allowed (they score 0, spec §7.1). */
export function validateLineup(entries: readonly LineupEntry[], positions: ReadonlyMap<number, Position | null>): void {
  const seen = new Set<number>();
  const used = new Map<string, number>();
  for (const e of entries) {
    if (seen.has(e.playerId)) throw new LineupError('A player is in the lineup twice');
    seen.add(e.playerId);
    if (!positions.has(e.playerId)) throw new LineupError('A player in the lineup is not on the roster');
    if (e.index < 0 || e.index >= SLOT_COUNTS[e.slot]) throw new LineupError(`No ${e.slot} slot ${e.index + 1}`);
    const key = `${e.slot}:${e.index}`;
    if (used.has(key)) throw new LineupError(`Two players in ${e.slot} ${e.index + 1}`);
    used.set(key, e.playerId);
    if (!eligible(e.slot, positions.get(e.playerId) ?? null)) {
      throw new LineupError(`A ${positions.get(e.playerId) ?? 'player with no position'} can't play ${e.slot}`);
    }
  }
}

/**
 * Moves player `a` to slot `to` (spec §7.4 swaps). If another player occupies `to`, the two swap places.
 * Both players must be unlocked, and the result must be valid.
 */
export function movePlayer(
  entries: readonly LineupEntry[],
  players: ReadonlyMap<number, LineupPlayer>,
  playerId: number,
  to: { slot: Slot; index: number },
): LineupEntry[] {
  const from = entries.find((e) => e.playerId === playerId);
  if (!from) throw new LineupError('That player is not in this lineup');
  if (players.get(playerId)?.locked) throw new LineupError('That player is locked for this gameweek');
  const other = entries.find((e) => e.slot === to.slot && e.index === to.index);
  if (other && other.playerId === playerId) return [...entries];
  if (other && players.get(other.playerId)?.locked) throw new LineupError('The player in that slot is locked for this gameweek');
  const next = entries.map((e) => {
    if (e.playerId === playerId) return { ...e, slot: to.slot, index: to.index };
    if (other && e.playerId === other.playerId) return { ...e, slot: from.slot, index: from.index };
    return e;
  });
  validateLineup(next, new Map([...players].map(([id, p]) => [id, p.position])));
  return next;
}

/** First free slot of a type, or null. */
export function freeIndex(entries: readonly LineupEntry[], slot: Slot): number | null {
  for (let i = 0; i < SLOT_COUNTS[slot]; i++) if (!entries.some((e) => e.slot === slot && e.index === i)) return i;
  return null;
}

/**
 * Places a newly acquired player: on the bench (spec §7.4: a player added after his fixture started lands on the
 * bench, locked). If the bench is full, the first empty eligible starting slot. Null if there's no room.
 */
export function placeNewPlayer(entries: readonly LineupEntry[], playerId: number, position: Position | null): LineupEntry | null {
  const bench = freeIndex(entries, 'BENCH');
  if (bench !== null) return { playerId, slot: 'BENCH', index: bench };
  for (const slot of ['WK', 'BAT', 'ALL', 'BWL', 'FLEX'] as Slot[]) {
    if (!eligible(slot, position)) continue;
    const i = freeIndex(entries, slot);
    if (i !== null) return { playerId, slot, index: i };
  }
  return null;
}

/**
 * A default lineup for a roster with no lineup yet (after the draft): fill starters by projection, best first,
 * then the bench. Deterministic for equal projections (by player id).
 */
export function autoLineup(players: readonly { playerId: number; position: Position | null; projection: number }[]): LineupEntry[] {
  const order = [...players].sort((a, b) => b.projection - a.projection || a.playerId - b.playerId);
  const out: LineupEntry[] = [];
  const rest: typeof order = [];
  for (const p of order) {
    let placed = false;
    for (const slot of ['WK', 'BAT', 'ALL', 'BWL'] as Slot[]) {
      if (!eligible(slot, p.position) || (slot === 'BAT' && p.position === 'WK' && freeIndex(out, 'WK') !== null)) continue;
      const i = freeIndex(out, slot);
      if (i !== null) {
        out.push({ playerId: p.playerId, slot, index: i });
        placed = true;
        break;
      }
    }
    if (!placed) rest.push(p);
  }
  for (const p of rest) {
    const slot: Slot = freeIndex(out, 'FLEX') !== null ? 'FLEX' : 'BENCH';
    const i = freeIndex(out, slot);
    if (i !== null) out.push({ playerId: p.playerId, slot, index: i });
  }
  return out;
}
