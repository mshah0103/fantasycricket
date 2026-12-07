/**
 * Playoffs (spec §6): top 6 qualify. Quarterfinals #3 v #6 and #4 v #5 (#1, #2 bye); semifinals reseeded, #1 v the
 * lowest remaining seed and #2 v the other; then the final. Seeds are 1-based positions in `seeds` (team ids).
 */
export type PlayoffRound = 'quarterfinal' | 'semifinal' | 'final';
export const PLAYOFF_TEAMS = 6;
export const PLAYOFF_ROUNDS: readonly PlayoffRound[] = ['quarterfinal', 'semifinal', 'final'];

export interface Pairing {
  home: number;
  away: number;
}

const seedOf = (seeds: readonly number[], teamId: number) => {
  const i = seeds.indexOf(teamId);
  if (i < 0) throw new Error(`Team ${teamId} is not seeded`);
  return i + 1;
};

/** Higher seed is home. */
export function quarterfinals(seeds: readonly number[]): Pairing[] {
  if (seeds.length < PLAYOFF_TEAMS) throw new Error(`Need ${PLAYOFF_TEAMS} seeds, got ${seeds.length}`);
  return [
    { home: seeds[2]!, away: seeds[5]! },
    { home: seeds[3]!, away: seeds[4]! },
  ];
}

/** Reseeded: #1 v the lowest remaining seed, #2 v the other. */
export function semifinals(seeds: readonly number[], quarterfinalWinners: readonly number[]): Pairing[] {
  const [lo, hi] = [...quarterfinalWinners].sort((a, b) => seedOf(seeds, b) - seedOf(seeds, a)); // lowest seed (largest number) first
  return [
    { home: seeds[0]!, away: lo! },
    { home: seeds[1]!, away: hi! },
  ];
}

export function finalPairing(seeds: readonly number[], semifinalWinners: readonly number[]): Pairing {
  const [a, b] = [...semifinalWinners].sort((x, y) => seedOf(seeds, x) - seedOf(seeds, y));
  return { home: a!, away: b! };
}

/** Who advances (spec §6): more points; a tie goes to higher regular-season PF, then the higher seed. */
export function playoffWinner(
  m: { homeTeamId: number; awayTeamId: number; homePoints: number; awayPoints: number },
  seeds: readonly number[],
  regularSeasonPF: ReadonlyMap<number, number>,
): number {
  if (m.homePoints !== m.awayPoints) return m.homePoints > m.awayPoints ? m.homeTeamId : m.awayTeamId;
  const ph = regularSeasonPF.get(m.homeTeamId) ?? 0;
  const pa = regularSeasonPF.get(m.awayTeamId) ?? 0;
  if (ph !== pa) return ph > pa ? m.homeTeamId : m.awayTeamId;
  return seedOf(seeds, m.homeTeamId) < seedOf(seeds, m.awayTeamId) ? m.homeTeamId : m.awayTeamId;
}
