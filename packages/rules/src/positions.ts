export type Position = 'WK' | 'BAT' | 'ALL' | 'BWL';
export const POSITIONS: readonly Position[] = ['WK', 'BAT', 'ALL', 'BWL'];

/** Spec §7.2 (commissioner decision 2026-11-26): Sportmonks' eight position labels → the league's four. */
const MAP: Record<string, Position> = {
  wicketkeeper: 'WK',
  batsman: 'BAT',
  'top order batter': 'BAT',
  'middle order batter': 'BAT',
  allrounder: 'ALL',
  'batting allrounder': 'ALL',
  'bowling allrounder': 'ALL',
  bowler: 'BWL',
};

/** The league position for a Sportmonks position label, or null when unknown (the commissioner sets it). */
export function mapPosition(sportmonksName: string | null | undefined): Position | null {
  if (!sportmonksName) return null;
  return MAP[sportmonksName.trim().toLowerCase()] ?? null;
}
