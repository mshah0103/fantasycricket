import { seededShuffle } from './random';

/**
 * Single round robin by the circle method (spec §6): the team order is shuffled with the seed,
 * the first team stays fixed and the rest rotate. Returns one array of pairs per round.
 * The order within a pair (home/away) is cosmetic: it alternates by round for the fixed team.
 */
export function roundRobin(teamIds: readonly string[], seed: number): [string, string][][] {
  const n = teamIds.length;
  if (n < 2 || n % 2 !== 0) throw new RangeError(`round robin needs an even number of teams (≥ 2), got ${n}`);
  const order = seededShuffle(teamIds, seed);
  const fixed = order[0]!;
  let rest = order.slice(1);
  const rounds: [string, string][][] = [];
  for (let r = 0; r < n - 1; r++) {
    const ring = [fixed, ...rest];
    const pairs: [string, string][] = [];
    for (let i = 0; i < n / 2; i++) {
      const a = ring[i]!;
      const b = ring[n - 1 - i]!;
      pairs.push(i === 0 && r % 2 === 1 ? [b, a] : [a, b]);
    }
    rounds.push(pairs);
    rest = [rest[rest.length - 1]!, ...rest.slice(0, -1)];
  }
  return rounds;
}
