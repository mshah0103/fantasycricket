import { and, asc, eq, isNull, isNotNull, max } from 'drizzle-orm';
import { gameweek, matchup, season, team, type Db } from '@fc/db';
import {
  finalPairing, PLAYOFF_ROUNDS, PLAYOFF_TEAMS, playoffWinner, quarterfinals, semifinals, type Pairing, type PlayoffRound,
} from '@fc/rules';
import { logActivity } from './activity';
import { seasonStandings } from './live';
import { getSeason } from './season';
import { inTx } from './tx';

/** The last regular-season gameweek: the round robin's last round (GW11 for 12 teams). 0 before a schedule. */
export async function regularSeasonWeeks(db: Db, seasonId: number): Promise<number> {
  const [r] = await db.select({ n: max(matchup.gameweekNumber) }).from(matchup).where(and(eq(matchup.seasonId, seasonId), isNull(matchup.round)));
  return r?.n ?? 0;
}

const ROUND_LABEL: Record<PlayoffRound, string> = { quarterfinal: 'Quarterfinals', semifinal: 'Semifinals', final: 'Final' };
export const playoffRoundLabel = (r: PlayoffRound | null) => (r ? ROUND_LABEL[r] : null);

/**
 * Keeps the playoff bracket in step with results (spec §6). Idempotent; the worker's close calls it, and so do
 * commissioner close/reopen:
 * - when the regular season's last gameweek is final, seeds #1–#6 are fixed from the standings;
 * - each round's matchups are created once the previous round is settled, and rebuilt (or removed) after a reopen
 *   while that round's gameweek hasn't started;
 * - each settled playoff matchup records who advanced (ties: regular-season PF, then seed).
 */
export async function advancePlayoffs(db: Db, seasonId: number) {
  const s = await getSeason(db, seasonId);
  const R = await regularSeasonWeeks(db, seasonId);
  if (R === 0) return { seeds: null as number[] | null, created: [] as PlayoffRound[] };
  const gws = new Map((await db.select().from(gameweek).where(eq(gameweek.seasonId, seasonId))).map((g) => [g.number, g]));
  const regularDone = gws.get(R)?.state === 'final';
  const firstPlayoffGw = gws.get(R + 1);
  const created: PlayoffRound[] = [];

  return inTx(db, async (tx) => {
    // Seeds: fixed once the regular season ends; recomputed after a reopen while the quarterfinals haven't started.
    let seeds = s.playoffSeeds ?? null;
    const seedsEditable = !firstPlayoffGw || firstPlayoffGw.state === 'upcoming';
    if (seedsEditable) {
      const next = regularDone ? (await seasonStandings(tx, seasonId)).slice(0, PLAYOFF_TEAMS).map((r) => r.teamId) : null;
      const usable = next && next.length === PLAYOFF_TEAMS ? next : null;
      if (JSON.stringify(usable) !== JSON.stringify(seeds)) {
        seeds = usable;
        await tx.update(season).set({ playoffSeeds: seeds }).where(eq(season.id, seasonId));
        if (seeds) {
          const names = new Map((await tx.select().from(team).where(eq(team.seasonId, seasonId))).map((t) => [t.id, t.name]));
          await logActivity(tx, s.leagueId, { kind: 'system' }, 'playoff_seeds', `Playoff seeds: ${seeds.map((id, i) => `#${i + 1} ${names.get(id)}`).join(', ')}`, { seeds });
        }
      }
    }

    const regPF = new Map((await seasonStandings(tx, seasonId)).map((r) => [r.teamId, r.pointsFor]));
    let winners: number[] | null = null; // winners of the previous round, once it's fully settled
    for (const [i, round] of PLAYOFF_ROUNDS.entries()) {
      const g = gws.get(R + 1 + i);
      if (!g) break;
      const existing = await tx.select().from(matchup).where(and(eq(matchup.seasonId, seasonId), eq(matchup.gameweekNumber, g.number), eq(matchup.round, round))).orderBy(asc(matchup.id));
      let want: Pairing[] | null = null;
      if (seeds) {
        if (round === 'quarterfinal') want = quarterfinals(seeds);
        else if (winners && round === 'semifinal') want = semifinals(seeds, winners);
        else if (winners && round === 'final') want = [finalPairing(seeds, winners)];
      }
      const same = want !== null && existing.length === want.length && want.every((p, k) => existing[k]!.homeTeamId === p.home && existing[k]!.awayTeamId === p.away);
      if (!same && g.state === 'upcoming') {
        if (existing.length) await tx.delete(matchup).where(and(eq(matchup.seasonId, seasonId), eq(matchup.gameweekNumber, g.number), eq(matchup.round, round)));
        if (want) {
          await tx.insert(matchup).values(want.map((p) => ({ seasonId, gameweekNumber: g.number, homeTeamId: p.home, awayTeamId: p.away, round })));
          created.push(round);
          await logActivity(tx, s.leagueId, { kind: 'system' }, 'playoff_round', `${ROUND_LABEL[round]} set for GW${g.number}`, { round, gameweek: g.number });
        }
      }
      // Record who advanced; the next round needs every matchup of this one settled.
      const current = await tx.select().from(matchup).where(and(eq(matchup.seasonId, seasonId), eq(matchup.gameweekNumber, g.number), eq(matchup.round, round)));
      const next: number[] = [];
      for (const m of current) {
        const w = m.settledAt && seeds ? playoffWinner({ homeTeamId: m.homeTeamId, awayTeamId: m.awayTeamId, homePoints: m.homePoints ?? 0, awayPoints: m.awayPoints ?? 0 }, seeds, regPF) : null;
        if (w !== m.winnerTeamId) await tx.update(matchup).set({ winnerTeamId: w }).where(eq(matchup.id, m.id));
        if (w !== null) next.push(w);
      }
      winners = current.length > 0 && next.length === current.length ? next : null;
    }
    return { seeds, created };
  });
}

/** The bracket for display: seeds and each round's matchups. */
export async function playoffBracket(db: Db, seasonId: number) {
  const s = await getSeason(db, seasonId);
  const R = await regularSeasonWeeks(db, seasonId);
  const names = new Map((await db.select().from(team).where(eq(team.seasonId, seasonId))).map((t) => [t.id, t.name]));
  const ms = await db.select().from(matchup).where(and(eq(matchup.seasonId, seasonId), isNotNull(matchup.round))).orderBy(asc(matchup.gameweekNumber), asc(matchup.id));
  const seeds = s.playoffSeeds ?? [];
  const seedOf = (id: number) => seeds.indexOf(id) + 1 || null;
  return {
    regularSeasonWeeks: R,
    seeds: seeds.map((id, i) => ({ seed: i + 1, teamId: id, name: names.get(id) ?? '?' })),
    rounds: PLAYOFF_ROUNDS.map((round, i) => ({
      round,
      label: ROUND_LABEL[round],
      gameweek: R + 1 + i,
      matchups: ms.filter((m) => m.round === round).map((m) => ({
        ...m,
        homeName: names.get(m.homeTeamId) ?? '?',
        awayName: names.get(m.awayTeamId) ?? '?',
        homeSeed: seedOf(m.homeTeamId),
        awaySeed: seedOf(m.awayTeamId),
      })),
    })),
    champion: ms.find((m) => m.round === 'final' && m.winnerTeamId)?.winnerTeamId ?? null,
  };
}
