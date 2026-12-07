import { describe, it, expect } from 'vitest';
import { autoLineup, LineupError, movePlayer, placeNewPlayer, validateLineup, type LineupEntry, type LineupPlayer } from '../src/index';

const P = (playerId: number, position: LineupPlayer['position'], locked = false): [number, LineupPlayer] => [playerId, { playerId, position, locked }];
const roster = new Map([P(1, 'WK'), P(2, 'BAT'), P(3, 'BAT'), P(4, 'ALL'), P(5, 'BWL'), P(6, 'BWL'), P(7, 'ALL'), P(8, 'BAT'), P(9, 'WK'), P(10, 'BWL', true), P(11, null), P(12, 'BAT', true)]);
const lineup: LineupEntry[] = [
  { playerId: 1, slot: 'WK', index: 0 }, { playerId: 2, slot: 'BAT', index: 0 }, { playerId: 3, slot: 'BAT', index: 1 },
  { playerId: 4, slot: 'ALL', index: 0 }, { playerId: 5, slot: 'BWL', index: 0 }, { playerId: 6, slot: 'BWL', index: 1 },
  { playerId: 7, slot: 'FLEX', index: 0 }, { playerId: 12, slot: 'FLEX', index: 1 },
  { playerId: 8, slot: 'BENCH', index: 0 }, { playerId: 9, slot: 'BENCH', index: 1 }, { playerId: 10, slot: 'BENCH', index: 2 }, { playerId: 11, slot: 'BENCH', index: 3 },
];
const positions = new Map([...roster].map(([id, p]) => [id, p.position]));

describe('lineups', () => {
  it('validates eligibility (WK can play BAT, nobody else can play WK)', () => {
    expect(() => validateLineup(lineup, positions)).not.toThrow();
    expect(() => validateLineup([{ playerId: 9, slot: 'BAT', index: 0 }], positions)).not.toThrow();
    expect(() => validateLineup([{ playerId: 2, slot: 'WK', index: 0 }], positions)).toThrow(LineupError);
    expect(() => validateLineup([{ playerId: 11, slot: 'ALL', index: 0 }], positions)).toThrow(/no position/);
    expect(() => validateLineup([{ playerId: 2, slot: 'BAT', index: 2 }], positions)).toThrow(/No BAT slot 3/);
  });
  it('swaps two unlocked players and refuses locked ones', () => {
    const next = movePlayer(lineup, roster, 8, { slot: 'BAT', index: 0 });
    expect(next.find((e) => e.playerId === 8)).toMatchObject({ slot: 'BAT', index: 0 });
    expect(next.find((e) => e.playerId === 2)).toMatchObject({ slot: 'BENCH', index: 0 });
    expect(() => movePlayer(lineup, roster, 10, { slot: 'BWL', index: 0 })).toThrow(/locked/);
    expect(() => movePlayer(lineup, roster, 8, { slot: 'FLEX', index: 1 })).toThrow(/slot is locked/);
    expect(() => movePlayer(lineup, roster, 2, { slot: 'BWL', index: 0 })).toThrow(LineupError); // BAT can't play BWL
  });
  it('swaps only when both sides stay eligible', () => {
    // moving WK 9 into WK slot swaps WK 1 to the bench: fine
    expect(movePlayer(lineup, roster, 9, { slot: 'WK', index: 0 }).find((e) => e.playerId === 1)!.slot).toBe('BENCH');
    // moving BAT 8 into BWL slot is invalid
    expect(() => movePlayer(lineup, roster, 8, { slot: 'BWL', index: 1 })).toThrow(LineupError);
  });
  it('places new players on the bench first', () => {
    expect(placeNewPlayer(lineup.slice(0, 8), 99, 'BWL')).toEqual({ playerId: 99, slot: 'BENCH', index: 0 });
    expect(placeNewPlayer(lineup, 99, 'BWL')).toBeNull();
  });
  it('auto lineup fills starters by projection', () => {
    const auto = autoLineup([...roster.values()].map((p) => ({ playerId: p.playerId, position: p.position, projection: 100 - p.playerId })));
    expect(auto).toHaveLength(12);
    expect(() => validateLineup(auto, positions)).not.toThrow();
    expect(auto.find((e) => e.playerId === 1)!.slot).toBe('WK');
    expect(auto.filter((e) => e.slot !== 'BENCH')).toHaveLength(8);
  });
});
