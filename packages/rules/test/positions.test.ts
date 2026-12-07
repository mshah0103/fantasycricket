import { describe, it, expect } from 'vitest';
import { mapPosition } from '../src/index';

describe('mapPosition', () => {
  it('maps all eight Sportmonks labels', () => {
    expect(mapPosition('Wicketkeeper')).toBe('WK');
    for (const n of ['Batsman', 'Top Order Batter', 'Middle Order Batter']) expect(mapPosition(n)).toBe('BAT');
    for (const n of ['Allrounder', 'Batting Allrounder', 'Bowling Allrounder']) expect(mapPosition(n)).toBe('ALL');
    expect(mapPosition('Bowler')).toBe('BWL');
  });
  it('returns null for missing or unknown labels', () => {
    expect(mapPosition(null)).toBeNull();
    expect(mapPosition('Coach')).toBeNull();
  });
});
