import { describe, it, expect } from 'vitest';
import { parseMatchNumber } from '../src/fieldMap.js';

describe('parseMatchNumber', () => {
  it('reads league-stage match numbers', () => {
    expect(parseMatchNumber('64th Match')).toBe(64);
    expect(parseMatchNumber('1st Match')).toBe(1);
    expect(parseMatchNumber('22nd Match')).toBe(22);
    expect(parseMatchNumber('3rd Match')).toBe(3);
  });
  it('returns null for playoffs and unknown rounds', () => {
    for (const r of ['Qualifier 1', 'Qualifier 2', 'Eliminator', 'Final', '', null, undefined]) {
      expect(parseMatchNumber(r)).toBeNull();
    }
  });
});
