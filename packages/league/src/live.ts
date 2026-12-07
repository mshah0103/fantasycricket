import { and, asc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { fixture, gameweek, jobRun, lineupEntry, matchup, player, playerMatch, seasonPlayer, statCorrection, team, type Db } from '@fc/db';
import { playerDistribution, winProbability, type SimStarter, type SimTeam } from '@fc/projections';
import { computeStandings, fixtureGroup, gameweekPhase, liveFixture, NOT_PLAYED_STATUSES } from '@fc/rules';
import { LeagueError, requireCommissioner, type Actor } from './actor';
import { logActivity } from './activity';
import { gameweekContext, gameweekPlayerPoints, scoringStarters, type FixtureRow } from './lineups';
import { projectionModel } from './playerQueries';
import { getSeason } from './season';
import { inTx } from './tx';
import { reapplyFixtureCorrections } from './corrections';
import { advancePlayoffs } from './playoffs';

/** One player's scored line from a poll (the worker normalizes and scores with @fc/sportmonks and @fc/scoring). */
export interface PolledPlayerMatch {
  sportmonksPlayerId: string;
  teamSmId: string;
  totalHalfPoints: number;
  rulesVersion: string;
  stats: Record<string, unknown>;
  components: unknown[];
  flags: unknown[];
}

export interface FixturePoll {
  sportmonksId: string;
  status: string;
  startingAt: string;
  /** Null until Sportmonks publishes lineups. */
  xi: { playing: string[]; substitutes: string[] } | null;
  /** Share of balls bowled, 0..1. */
  progress: number;
  /** Null for a pre-match poll (nothing to score yet). */
  players: PolledPlayerMatch[] | null;
  flags: unknown[];
}

/**
 * Applies one poll of a fixture (spec §11 steps 2–5): updates the fixture, stores provisional player-match points,
 * and moves gameweek states along. A fixture in a final gameweek is left alone (a commissioner reopen first).
 * Returns whether any player's points changed.
 */
export async function applyFixturePoll(db: Db, seasonId: number, poll: FixturePoll, now: Date = new Date()): Promise<{ changed: boolean }> {
  const s = await getSeason(db, seasonId);
  const result = await inTx(db, async (tx) => {
    const [f] = await tx.select().from(fixture).where(and(eq(fixture.seasonId, seasonId), eq(fixture.sportmonksId, poll.sportmonksId)));
    if (!f) throw new LeagueError(`Fixture ${poll.sportmonksId} is not in this season; import fixtures first`);
    const gw = f.gameweekId === null ? null : (await tx.select().from(gameweek).where(eq(gameweek.id, f.gameweekId)))[0]!;
    const group = fixtureGroup(poll.status);
    const at = now.toISOString();
    const notPlayed = NOT_PLAYED_STATUSES.includes(poll.status);
    // Spec §6: once its gameweek is live, a fixture not played as scheduled scores nothing.
    const voided = f.voided || (notPlayed && gw !== null && gw.state !== 'upcoming');
    await tx
      .update(fixture)
      .set({
        status: poll.status,
        liveAt: f.liveAt ?? (group === 'live' ? at : null),
        finishedAt: group === 'finished' ? (f.finishedAt ?? at) : null,
        lastPolledAt: at,
        lastPollOkAt: at,
        lastPollError: null,
        repullRequestedAt: null,
        xi: poll.xi ?? f.xi,
        progress: group === 'finished' ? 1 : poll.progress,
        voided,
        flags: poll.flags,
      })
      .where(eq(fixture.id, f.id));

    let changed = false;
    if (poll.players && poll.players.length && gw?.state !== 'final') {
      const keys = [...new Set(poll.players.map((p) => p.sportmonksPlayerId))];
      const known = new Map(
        (await tx.select({ id: player.id, sm: player.sportmonksId }).from(player).where(inArray(player.sportmonksId, keys))).map((r) => [r.sm!, r.id]),
      );
      const missing = keys.filter((k) => !known.has(k));
      if (missing.length) {
        // Not in the pool yet (e.g. a replacement signed today): the next squad sync names him.
        const inserted = await tx.insert(player).values(missing.map((k) => ({ sportmonksId: k, name: `Player ${k}` }))).onConflictDoNothing().returning({ id: player.id, sm: player.sportmonksId });
        for (const r of inserted) known.set(r.sm!, r.id);
      }
      const before = new Map(
        (await tx.select({ playerId: playerMatch.playerId, total: playerMatch.totalHalfPoints }).from(playerMatch).where(eq(playerMatch.fixtureSmId, f.sportmonksId))).map((r) => [r.playerId, r.total]),
      );
      const rows = poll.players.map((p) => ({
        playerId: known.get(p.sportmonksPlayerId)!,
        fixtureSmId: f.sportmonksId,
        year: s.year,
        startingAt: f.startingAt,
        round: f.round,
        matchNumber: f.matchNumber,
        teamSmId: p.teamSmId,
        opponentSmId: p.teamSmId === f.localTeamSmId ? f.visitorTeamSmId : f.localTeamSmId,
        totalHalfPoints: p.totalHalfPoints,
        rulesVersion: p.rulesVersion,
        stats: p.stats,
        components: p.components,
        flags: p.flags,
        final: false,
      }));
      for (const r of rows) if (before.get(r.playerId) !== r.totalHalfPoints) changed = true;
      await tx
        .insert(playerMatch)
        .values(rows)
        .onConflictDoUpdate({
          target: [playerMatch.playerId, playerMatch.fixtureSmId],
          set: {
            teamSmId: sql`excluded.team_sm_id`,
            opponentSmId: sql`excluded.opponent_sm_id`,
            totalHalfPoints: sql`excluded.total_half_points`,
            rulesVersion: sql`excluded.rules_version`,
            stats: sql`excluded.stats`,
            components: sql`excluded.components`,
            flags: sql`excluded.flags`,
            final: sql`false`,
          },
        });
      await reapplyFixtureCorrections(tx, f.sportmonksId);
      // A player dropped from a later poll's scorecard (a correction) no longer scores.
      const corrected = new Set(
        (await tx.select({ playerId: statCorrection.playerId }).from(statCorrection).where(eq(statCorrection.fixtureSmId, f.sportmonksId))).map((r) => r.playerId),
      );
      const gone = [...before.keys()].filter((id) => !rows.some((r) => r.playerId === id) && !corrected.has(id));
      if (gone.length) {
        await tx.delete(playerMatch).where(and(eq(playerMatch.fixtureSmId, f.sportmonksId), inArray(playerMatch.playerId, gone)));
        changed = true;
      }
    }
    return { changed };
  });
  await advanceGameweeks(db, seasonId, now);
  return result;
}

/** Records a failed poll for the health page. */
export async function recordPollError(db: Db, seasonId: number, sportmonksId: string, message: string, now: Date = new Date()) {
  await db
    .update(fixture)
    .set({ lastPolledAt: now.toISOString(), lastPollError: message.slice(0, 500) })
    .where(and(eq(fixture.seasonId, seasonId), eq(fixture.sportmonksId, sportmonksId)));
}

/** Moves non-final gameweeks between upcoming, live and awaiting close (spec §10.2). Final needs the daily run. */
export async function advanceGameweeks(db: Db, seasonId: number, now: Date = new Date()) {
  const s = await getSeason(db, seasonId);
  const gws = await db.select().from(gameweek).where(eq(gameweek.seasonId, seasonId)).orderBy(asc(gameweek.number));
  const fxs = await db.select().from(fixture).where(eq(fixture.seasonId, seasonId));
  for (const g of gws) {
    if (g.state === 'final') continue;
    const next = gameweekPhase(fxs.filter((f) => f.gameweekId === g.id).map(liveFixture), g.windowEnd, now);
    if (next === g.state) continue;
    // Never back to upcoming once live (a fixture that went live then got postponed doesn't unlock anyone).
    if (next === 'upcoming') continue;
    await inTx(db, async (tx) => {
      await tx.update(gameweek).set({ state: next }).where(eq(gameweek.id, g.id));
      await logActivity(tx, s.leagueId, { kind: 'system' }, 'gameweek_state', `GW${g.number} is ${next === 'live' ? 'live' : 'waiting to close'}`, {
        gameweek: g.number,
        from: g.state,
        to: next,
      });
    });
  }
}

/** Each team's starters' points in a gameweek (half-points), by player. */
export async function gameweekTeamScores(db: Db, gameweekId: number) {
  const ctx = await gameweekContext(db, gameweekId);
  const entries = await db.select().from(lineupEntry).where(eq(lineupEntry.gameweekId, gameweekId));
  const starters = scoringStarters(entries);
  const points = await gameweekPlayerPoints(db, ctx.fixtures, starters.map((e) => e.playerId));
  const out = new Map<number, { total: number; byPlayer: Map<number, number> }>();
  for (const e of starters) {
    const t = out.get(e.teamId) ?? { total: 0, byPlayer: new Map() };
    const p = points.get(e.playerId) ?? 0;
    t.byPlayer.set(e.playerId, p);
    t.total += p;
    out.set(e.teamId, t);
  }
  return { ctx, scores: out };
}

/**
 * Closes a gameweek (spec §10.2 step 4): freezes its player-match points, settles its matchups and marks it final.
 * The worker re-pulls every fixture first. The daily run closes gameweeks awaiting close; the commissioner can
 * close one early (logged).
 */
export async function closeGameweek(db: Db, actor: Actor, gameweekId: number, now: Date = new Date()) {
  const ctx = await gameweekContext(db, gameweekId);
  requireCommissioner(actor, ctx.season.leagueId);
  if (ctx.gw.state === 'final') throw new LeagueError(`GW${ctx.gw.number} is already final`);
  const early = ctx.gw.state !== 'awaiting_close';
  const { scores } = await gameweekTeamScores(db, gameweekId);
  const out = await inTx(db, async (tx) => {
    const ids = ctx.fixtures.map((f) => f.sportmonksId);
    if (ids.length) await tx.update(playerMatch).set({ final: true }).where(inArray(playerMatch.fixtureSmId, ids));
    const ms = await tx.select().from(matchup).where(and(eq(matchup.seasonId, ctx.gw.seasonId), eq(matchup.gameweekNumber, ctx.gw.number)));
    const at = now.toISOString();
    for (const m of ms) {
      const h = scores.get(m.homeTeamId)?.total ?? 0;
      const a = scores.get(m.awayTeamId)?.total ?? 0;
      await tx
        .update(matchup)
        .set({ homePoints: h, awayPoints: a, settledAt: at, homeWinProb: h > a ? 1 : h < a ? 0 : 0.5, winProbAt: at })
        .where(eq(matchup.id, m.id));
    }
    await tx.update(gameweek).set({ state: 'final', closedAt: at }).where(eq(gameweek.id, gameweekId));
    await logActivity(tx, ctx.season.leagueId, actor, 'gameweek_closed', `GW${ctx.gw.number} is final${early ? ' (closed early by the commissioner)' : ''}`, {
      gameweek: ctx.gw.number,
      early,
      matchups: ms.length,
    });
    return { matchups: ms.length };
  });
  await advancePlayoffs(db, ctx.gw.seasonId);
  return out;
}

/** Reopens a final gameweek (spec §10.2): logged with a reason; closing again re-settles. */
export async function reopenGameweek(db: Db, actor: Actor, gameweekId: number, reason: string, now: Date = new Date()) {
  const ctx = await gameweekContext(db, gameweekId);
  requireCommissioner(actor, ctx.season.leagueId);
  if (ctx.gw.state !== 'final') throw new LeagueError(`GW${ctx.gw.number} isn't final`);
  if (!reason.trim()) throw new LeagueError('A reason is required to reopen a gameweek');
  await inTx(db, async (tx) => {
    await tx.update(gameweek).set({ state: 'awaiting_close', closedAt: null, reopenedAt: now.toISOString() }).where(eq(gameweek.id, gameweekId));
    await tx
      .update(matchup)
      .set({ settledAt: null })
      .where(and(eq(matchup.seasonId, ctx.gw.seasonId), eq(matchup.gameweekNumber, ctx.gw.number)));
    await logActivity(tx, ctx.season.leagueId, actor, 'gameweek_reopened', `GW${ctx.gw.number} reopened: ${reason.trim()}`, {
      gameweek: ctx.gw.number,
      reason: reason.trim(),
    });
  });
  await advancePlayoffs(db, ctx.gw.seasonId);
}

/**
 * Gameweeks the daily run at `runTime` (its scheduled 03:00 ET) should close (spec §10.2): awaiting close, with
 * every fixture finished before that 03:00. A late catch-up run never closes a gameweek early.
 */
export async function gameweeksToClose(db: Db, seasonId: number, runTime: Date) {
  const gws = await db.select().from(gameweek).where(and(eq(gameweek.seasonId, seasonId), eq(gameweek.state, 'awaiting_close'))).orderBy(asc(gameweek.number));
  const out = [];
  for (const g of gws) {
    const fxs = await db.select().from(fixture).where(eq(fixture.gameweekId, g.id));
    const last = Math.max(0, ...fxs.map((f) => new Date(f.finishedAt ?? f.lastPolledAt ?? f.startingAt).getTime()));
    if (last < runTime.getTime()) out.push(g);
  }
  return out;
}

/** Standings from settled matchups (spec §6). */
export async function seasonStandings(db: Db, seasonId: number) {
  const teams = await db.select().from(team).where(eq(team.seasonId, seasonId)).orderBy(asc(team.id));
  // Regular season only (spec §6): playoff results don't change the standings.
  const ms = await db.select().from(matchup).where(and(eq(matchup.seasonId, seasonId), isNotNull(matchup.settledAt), isNull(matchup.round)));
  const rows = computeStandings(
    teams.map((t) => t.id),
    ms.map((m) => ({ homeTeamId: m.homeTeamId, awayTeamId: m.awayTeamId, homePoints: m.homePoints ?? 0, awayPoints: m.awayPoints ?? 0 })),
  );
  const names = new Map(teams.map((t) => [t.id, t.name]));
  return rows.map((r, i) => ({ ...r, rank: i + 1, name: names.get(r.teamId) ?? '?' }));
}

/** Win-probability seed: fixed per matchup so results are reproducible (spec §12.4). */
const seedFor = (matchupId: number) => 1000 + matchupId;

/**
 * Recomputes win probability for every matchup in a gameweek (spec §12.4) and stores it. Banked points come from
 * the scoreboard; each scoring starter's remaining fixtures are simulated from his score history.
 */
export async function refreshWinProbabilities(db: Db, gameweekId: number, now: Date = new Date(), runs?: number) {
  const { ctx, scores } = await gameweekTeamScores(db, gameweekId);
  if (ctx.gw.state === 'final') return 0;
  const ms = await db.select().from(matchup).where(and(eq(matchup.seasonId, ctx.gw.seasonId), eq(matchup.gameweekNumber, ctx.gw.number)));
  if (ms.length === 0) return 0;
  const model = await projectionModel(db, ctx.gw.seasonId);
  const entries = scoringStarters(await db.select().from(lineupEntry).where(eq(lineupEntry.gameweekId, gameweekId)));
  const players = entries.length
    ? new Map(
        (await db.select({ id: player.id, sm: player.sportmonksId, position: player.position }).from(player).where(inArray(player.id, entries.map((e) => e.playerId)))).map((p) => [p.id, p]),
      )
    : new Map();
  const franchises = await franchiseOf(db, ctx.gw.seasonId, entries.map((e) => e.playerId));
  const simTeam = (teamId: number): SimTeam => ({
    banked: scores.get(teamId)?.total ?? 0,
    starters: entries
      .filter((e) => e.teamId === teamId)
      .map((e): SimStarter => {
        const p = players.get(e.playerId);
        const fr = franchises.get(e.playerId) ?? null;
        const chance = model.projections.get(e.playerId)?.chance ?? 0.5;
        const remaining = remainingMatches(ctx.fixtures, fr, p?.sm ?? null, chance);
        return {
          dist: playerDistribution(model.histories.get(e.playerId) ?? [], model.positionScores.get(p?.position ?? '?') ?? []),
          remaining,
        };
      }),
  });
  const at = now.toISOString();
  for (const m of ms) {
    const p = winProbability(simTeam(m.homeTeamId), simTeam(m.awayTeamId), { seed: seedFor(m.id), runs });
    const home = p.home + p.tie / 2;
    await db.update(matchup).set({ homeWinProb: home, winProbAt: at }).where(eq(matchup.id, m.id));
  }
  return ms.length;
}

/** A starter's remaining matches this gameweek: unstarted fixtures at full scale, live ones scaled (spec §12.4). */
export function remainingMatches(fixtures: readonly FixtureRow[], franchiseSmId: string | null, smId: string | null, chance: number) {
  if (!franchiseSmId) return [];
  return fixtures
    .filter((f) => !f.voided && (f.localTeamSmId === franchiseSmId || f.visitorTeamSmId === franchiseSmId))
    .flatMap((f) => {
      const g = fixtureGroup(f.status);
      if (g === 'finished') return [];
      let c = chance;
      if (f.xi && smId) {
        if (f.xi.playing.includes(smId)) c = 1;
        else if (!f.xi.substitutes.includes(smId)) c = 0; // a named substitute keeps his pre-toss value
      }
      return [{ chance: c, scale: g === 'live' ? Math.max(0, 1 - f.progress) : 1 }];
    });
}

async function franchiseOf(db: Db, seasonId: number, playerIds: number[]): Promise<Map<number, string | null>> {
  if (playerIds.length === 0) return new Map();
  const rows = await db
    .select({ playerId: seasonPlayer.playerId, fr: seasonPlayer.franchiseSmId })
    .from(seasonPlayer)
    .where(and(eq(seasonPlayer.seasonId, seasonId), inArray(seasonPlayer.playerId, playerIds)));
  return new Map(rows.map((r) => [r.playerId, r.fr]));
}

/** Records a worker job run for the health page. */
export async function recordJob(db: Db, name: string, ok: boolean, detail: Record<string, unknown> = {}, error?: string, now: Date = new Date()) {
  const at = now.toISOString();
  await db
    .insert(jobRun)
    .values({ name, lastRunAt: at, lastOkAt: ok ? at : null, lastError: ok ? null : (error ?? 'failed').slice(0, 500), detail })
    .onConflictDoUpdate({
      target: jobRun.name,
      set: ok ? { lastRunAt: at, lastOkAt: at, lastError: null, detail } : { lastRunAt: at, lastError: (error ?? 'failed').slice(0, 500), detail },
    });
}

export async function getJob(db: Db, name: string) {
  const [j] = await db.select().from(jobRun).where(eq(jobRun.name, name));
  return j ?? null;
}

/** The commissioner's health page (spec §11): worker jobs, per-fixture polls and open data flags. */
export async function healthView(db: Db, seasonId: number) {
  const jobs = await db.select().from(jobRun);
  const gws = await db.select().from(gameweek).where(eq(gameweek.seasonId, seasonId)).orderBy(asc(gameweek.number));
  const fxs = await db.select().from(fixture).where(eq(fixture.seasonId, seasonId)).orderBy(asc(fixture.startingAt));
  const byGw = new Map(gws.map((g) => [g.id, g]));
  // Fixtures that matter now: live or closing gameweeks, the next upcoming one, and the last final one.
  const lastFinal = [...gws].reverse().find((g) => g.state === 'final');
  const nextUpcoming = gws.find((g) => g.state === 'upcoming');
  const show = new Set(gws.filter((g) => g.state === 'live' || g.state === 'awaiting_close' || g === nextUpcoming || g === lastFinal).map((g) => g.id));
  const relevant = fxs.filter((f) => f.gameweekId !== null && show.has(f.gameweekId));
  return {
    jobs: new Map(jobs.map((j) => [j.name, j])),
    fixtures: relevant.map((f) => ({ ...f, gameweek: f.gameweekId ? byGw.get(f.gameweekId)! : null })),
  };
}
