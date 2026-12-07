/** Half-points → "92.5". */
export const pts = (halfPoints: number | null | undefined, digits = 1) =>
  halfPoints === null || halfPoints === undefined ? '–' : (halfPoints / 2).toFixed(digits);

export const overs = (legalBalls: number) => `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;

export const POSITIONS = ['WK', 'BAT', 'ALL', 'BWL'] as const;
