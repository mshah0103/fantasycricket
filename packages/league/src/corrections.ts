import { and, eq } from 'drizzle-orm';
import { fixture, gameweek, player, playerMatch, season, seasonPlayer, statCorrection, type Db } from '@fc/db';
import { scorePlayerMatch, type PhaseStats, type PlayerMatchStats } from '@fc/scoring';
import { LeagueError, requireCommissioner, type Actor } from './actor';
import { logActivity } from './activity';
import { closeGameweek, reopenGameweek } from './live';
import { inTx } from './tx';

/** Fields a commissioner can correct (spec §13), regulation play. */
export const CORRECTABLE_FIELDS = {
  'batting.runs': 'Runs',
  'batting.ballsFaced': 'Balls faced',
  'batting.fours': 'Fours',
  'batting.sixes': 'Sixes',
  'bowling.legalBalls': 'Legal balls bowled',
  'bowling.runsConceded': 'Runs conceded',
  'bowling.wickets': 'Wickets',
  'bowling.dots': 'Dot balls',
  'bowling.maidens': 'Maidens',
  'bowling.wideDeliveries': 'Wides',
  'bowling.noBallDeliveries': 'No-balls',
  'fielding.catches': 'Catches',
  'fielding.stumpings': 'Stumpings',
  'fielding.runOuts': 'Run-outs',
} as const;
export type CorrectableField = keyof typeof CORRECTABLE_FIELDS;

const emptyPhase = (): PhaseStats => ({ batting: null, bowling: null, fielding: { catches: 0, stumpings: 0, runOuts: 0 } });

/** Source stats with corrections applied over them (regulation phase). */
export function applyCorrections(stats: PlayerMatchStats, corrections: readonly { field: string; value: number }[]): PlayerMatchStats {
  const out: PlayerMatchStats = structuredClone(stats);
  out.regulation ??= emptyPhase();
  for (const c of corrections) {
    const [group, key] = c.field.split('.') as ['batting' | 'bowling' | 'fielding', string];
    if (group === 'batting') {
      out.regulation.batting ??= { runs: 0, ballsFaced: 0, fours: 0, sixes: 0, dismissal: null };
      (out.regulation.batting as unknown as Record<string, number>)[key] = c.value;
    } else if (group === 'bowling') {
      out.regulation.bowling ??= { legalBalls: 0, runsConceded: 0, wickets: 0, dots: 0, maidens: 0, wideDeliveries: 0, noBallDeliveries: 0 };
      (out.regulation.bowling as unknown as Record<string, number>)[key] = c.value;
    } else {
      (out.regulation.fielding as unknown as Record<string, number>)[key] = c.value;
    }
  }
  return out;
}

/** Rescores one player-match from its source stats plus every correction on it. */
export async function rescorePlayerMatch(tx: Db, playerId: number, fixtureSmId: string) {
  const [row] = await tx.select().from(playerMatch).where(and(eq(playerMatch.playerId, playerId), eq(playerMatch.fixtureSmId, fixtureSmId)));
  if (!row) return;
  const corrections = await tx.select().from(statCorrection).where(and(eq(statCorrection.playerId, playerId), eq(statCorrection.fixtureSmId, fixtureSmId)));
  const stats = row.stats as unknown as PlayerMatchStats;
  const score = scorePlayerMatch(applyCorrections(stats, corrections));
  const components = [...score.components, ...corrections.map((c) => ({ code: 'commissioner_correction', field: c.field, value: c.value, reason: c.reason }))];
  await tx.update(playerMatch).set({ totalHalfPoints: score.totalHalfPoints, components }).where(eq(playerMatch.id, row.id));
}

/** Re-applies corrections after a poll rewrote a fixture's rows (called by applyFixturePoll). */
export async function reapplyFixtureCorrections(tx: Db, fixtureSmId: string) {
  const rows = await tx.select({ playerId: statCorrection.playerId }).from(statCorrection).where(eq(statCorrection.fixtureSmId, fixtureSmId));
  for (const playerId of new Set(rows.map((r) => r.playerId))) await rescorePlayerMatch(tx, playerId, fixtureSmId);
}

/**
 * A commissioner stat correction (spec §10.2, §13): sets (or, with null, removes) one field, rescores, and logs it
 * with the required reason. On a final gameweek it is one action: reopen, rescore, close again.
 */
export async function correctStat(
  db: Db,
  actor: Actor,
  seasonId: number,
  playerId: number,
  fixtureSmId: string,
  field: CorrectableField,
  value: number | null,
  reason: string,
  now: Date = new Date(),
) {
  const [s] = await db.select().from(season).where(eq(season.id, seasonId));
  if (!s) throw new LeagueError('No such season');
  requireCommissioner(actor, s.leagueId);
  if (!(field in CORRECTABLE_FIELDS)) throw new LeagueError('That field can’t be corrected');
  if (value !== null && (!Number.isInteger(value) || value < 0)) throw new LeagueError('Values are whole numbers, 0 or more');
  if (!reason.trim()) throw new LeagueError('A reason is required');
  const [f] = await db.select().from(fixture).where(and(eq(fixture.seasonId, seasonId), eq(fixture.sportmonksId, fixtureSmId)));
  if (!f) throw new LeagueError('No such fixture this season');
  const [gw] = f.gameweekId ? await db.select().from(gameweek).where(eq(gameweek.id, f.gameweekId)) : [];
  const wasFinal = gw?.state === 'final';
  if (wasFinal) await reopenGameweek(db, actor, gw.id, `Stat correction: ${reason.trim()}`, now);
  await inTx(db, async (tx) => {
    const [row] = await tx.select().from(playerMatch).where(and(eq(playerMatch.playerId, playerId), eq(playerMatch.fixtureSmId, fixtureSmId)));
    if (!row) {
      // e.g. a substitute fielder missing from the scorecard: start him from empty stats on his franchise
      const [sp] = await tx.select().from(seasonPlayer).where(and(eq(seasonPlayer.seasonId, seasonId), eq(seasonPlayer.playerId, playerId)));
      const teamSmId = sp?.franchiseSmId;
      if (!teamSmId || (teamSmId !== f.localTeamSmId && teamSmId !== f.visitorTeamSmId)) throw new LeagueError('He didn’t play in that fixture');
      const stats: PlayerMatchStats = { fixtureId: fixtureSmId, playerId: String(playerId), teamId: teamSmId, regulation: emptyPhase(), superOver: null, flags: [] };
      await tx.insert(playerMatch).values({
        playerId, fixtureSmId, year: s.year, startingAt: f.startingAt, round: f.round, matchNumber: f.matchNumber, teamSmId,
        opponentSmId: teamSmId === f.localTeamSmId ? f.visitorTeamSmId : f.localTeamSmId,
        totalHalfPoints: 0, rulesVersion: 't20-v0.7', stats: stats as unknown as Record<string, unknown>, components: [], final: false,
      });
    }
    if (value === null) {
      await tx.delete(statCorrection).where(and(eq(statCorrection.playerId, playerId), eq(statCorrection.fixtureSmId, fixtureSmId), eq(statCorrection.field, field)));
    } else {
      await tx
        .insert(statCorrection)
        .values({ seasonId, playerId, fixtureSmId, field, value, reason: reason.trim(), actorEmail: actor.kind === 'member' ? actor.email : null, createdAt: now.toISOString() })
        .onConflictDoUpdate({ target: [statCorrection.playerId, statCorrection.fixtureSmId, statCorrection.field], set: { value, reason: reason.trim() } });
    }
    await rescorePlayerMatch(tx, playerId, fixtureSmId);
    const [p] = await tx.select({ name: player.name }).from(player).where(eq(player.id, playerId));
    await logActivity(
      tx,
      s.leagueId,
      actor,
      'stat_correction',
      `${p?.name ?? playerId}, ${f.round ?? fixtureSmId}: ${CORRECTABLE_FIELDS[field]} ${value === null ? 'back to the source' : `set to ${value}`} (${reason.trim()})`,
      { playerId, fixtureSmId, field, value },
    );
  });
  if (wasFinal) await closeGameweek(db, actor, gw.id, now);
}

/** Commissioner marks a fixture postponed (scores nothing) or undoes it (spec §13). */
export async function setFixtureVoided(db: Db, actor: Actor, fixtureId: number, voided: boolean) {
  const [row] = await db.select({ f: fixture, leagueId: season.leagueId }).from(fixture).innerJoin(season, eq(season.id, fixture.seasonId)).where(eq(fixture.id, fixtureId));
  if (!row) throw new LeagueError('No such fixture');
  requireCommissioner(actor, row.leagueId);
  await inTx(db, async (tx) => {
    await tx.update(fixture).set({ voided }).where(eq(fixture.id, fixtureId));
    await logActivity(tx, row.leagueId, actor, voided ? 'fixture_postponed' : 'fixture_unpostponed', `${row.f.round ?? row.f.sportmonksId} ${voided ? 'marked postponed: it scores nothing' : 'no longer marked postponed'}`, { fixtureId });
  });
}

/** Commissioner asks the worker to re-pull a fixture on its next cycle (spec §13). */
export async function requestRepull(db: Db, actor: Actor, fixtureId: number, now: Date = new Date()) {
  const [row] = await db.select({ f: fixture, leagueId: season.leagueId }).from(fixture).innerJoin(season, eq(season.id, fixture.seasonId)).where(eq(fixture.id, fixtureId));
  if (!row) throw new LeagueError('No such fixture');
  requireCommissioner(actor, row.leagueId);
  await inTx(db, async (tx) => {
    await tx.update(fixture).set({ repullRequestedAt: now.toISOString() }).where(eq(fixture.id, fixtureId));
    await logActivity(tx, row.leagueId, actor, 'fixture_repull', `Re-pull requested for ${row.f.round ?? row.f.sportmonksId}`, { fixtureId });
  });
}
