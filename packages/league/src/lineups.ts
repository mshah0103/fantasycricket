import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import {
  fixture, gameweek, lineupEntry, player, playerMatch, roster, season, seasonPlayer, team, type Db, type PlayerPosition,
} from '@fc/db';
import {
  autoLineup, eligible, franchiseLockTimes, isPlayerLocked, isStarter, liveFixture, LineupError, movePlayer, placeNewPlayer,
  type LineupEntry, type Slot,
} from '@fc/rules';
import { LeagueError, PermissionError, isCommissioner, type Actor } from './actor';
import { logActivity } from './activity';
import { projectSeasonPool } from './playerQueries';
import { inTx } from './tx';

export type GameweekRow = typeof gameweek.$inferSelect;
export type FixtureRow = typeof fixture.$inferSelect;

/** A gameweek with its season, fixtures and franchise lock times (spec §7.4). */
export async function gameweekContext(db: Db, gameweekId: number) {
  const [row] = await db.select({ gw: gameweek, s: season }).from(gameweek).innerJoin(season, eq(season.id, gameweek.seasonId)).where(eq(gameweek.id, gameweekId));
  if (!row) throw new LeagueError(`No gameweek ${gameweekId}`);
  const fixtures = await db.select().from(fixture).where(eq(fixture.gameweekId, gameweekId)).orderBy(asc(fixture.startingAt), asc(fixture.id));
  return { gw: row.gw, season: row.s, fixtures, locks: franchiseLockTimes(fixtures.map(liveFixture)) };
}

/**
 * Gameweeks whose lineups exist and can be edited: not final, and either the first gameweek or one whose previous
 * gameweek has started (so its lineup is copied from a settled-enough previous lineup, spec §7.4).
 */
export async function activeGameweeks(db: Db, seasonId: number): Promise<GameweekRow[]> {
  const gws = await db.select().from(gameweek).where(eq(gameweek.seasonId, seasonId)).orderBy(asc(gameweek.number));
  return gws.filter((g, i) => g.state !== 'final' && (i === 0 || gws[i - 1]!.state !== 'upcoming'));
}

/** The gameweek a manager most likely wants: the earliest active one that isn't waiting to close, else the earliest. */
export async function currentGameweek(db: Db, seasonId: number): Promise<GameweekRow | null> {
  const active = await activeGameweeks(db, seasonId);
  return active.find((g) => g.state === 'upcoming' || g.state === 'live') ?? active[0] ?? null;
}

async function rosterPlayers(tx: Db, seasonId: number, teamId: number) {
  return tx
    .select({ playerId: roster.playerId, position: player.position, franchiseSmId: seasonPlayer.franchiseSmId })
    .from(roster)
    .innerJoin(player, eq(player.id, roster.playerId))
    .leftJoin(seasonPlayer, and(eq(seasonPlayer.playerId, roster.playerId), eq(seasonPlayer.seasonId, seasonId)))
    .where(and(eq(roster.seasonId, seasonId), eq(roster.teamId, teamId), isNull(roster.droppedAt)));
}

const toEntry = (r: { playerId: number; slot: Slot; slotIndex: number }): LineupEntry => ({ playerId: r.playerId, slot: r.slot, index: r.slotIndex });

/**
 * Makes a team's lineup for a gameweek match its roster (spec §7.4):
 * - A new lineup is a copy of the previous gameweek's (or, for the first, the best lineup by projection).
 * - Players no longer on the roster leave it; unlocked players whose position no longer fits their slot move.
 * - Players new to the roster are placed on the bench (or an open eligible slot). One who joins after his
 *   franchise's fixture started is locked and scores nothing this gameweek (`forced_lock_at`).
 */
export async function ensureLineup(tx: Db, gameweekId: number, teamId: number, now: Date = new Date()) {
  const ctx = await gameweekContext(tx, gameweekId);
  const seasonId = ctx.gw.seasonId;
  const players = await rosterPlayers(tx, seasonId, teamId);
  const byId = new Map(players.map((p) => [p.playerId, p]));
  let rows = await tx.select().from(lineupEntry).where(and(eq(lineupEntry.gameweekId, gameweekId), eq(lineupEntry.teamId, teamId)));

  if (rows.length === 0 && players.length > 0) {
    const [prevGw] = await tx.select().from(gameweek).where(and(eq(gameweek.seasonId, seasonId), eq(gameweek.number, ctx.gw.number - 1)));
    const prev = prevGw
      ? await tx.select().from(lineupEntry).where(and(eq(lineupEntry.gameweekId, prevGw.id), eq(lineupEntry.teamId, teamId)))
      : [];
    let base: LineupEntry[];
    if (prev.length) {
      base = prev.map(toEntry).filter((e) => byId.has(e.playerId));
    } else {
      const proj = await projectSeasonPool(tx, seasonId);
      base = autoLineup(players.map((p) => ({ playerId: p.playerId, position: p.position, projection: proj.get(p.playerId)?.perMatch ?? 0 })));
    }
    if (base.length) {
      await tx.insert(lineupEntry).values(base.map((e) => ({ gameweekId, teamId, playerId: e.playerId, slot: e.slot, slotIndex: e.index })));
    }
    rows = await tx.select().from(lineupEntry).where(and(eq(lineupEntry.gameweekId, gameweekId), eq(lineupEntry.teamId, teamId)));
  }

  const locked = (playerId: number, forcedLockAt: string | null) =>
    isPlayerLocked(byId.get(playerId)?.franchiseSmId ?? null, ctx.locks, now, forcedLockAt);
  const stale = rows.filter((r) => {
    const p = byId.get(r.playerId);
    if (!p) return true;
    return !locked(r.playerId, r.forcedLockAt) && !eligible(r.slot, p.position);
  });
  if (stale.length) await tx.delete(lineupEntry).where(inArray(lineupEntry.id, stale.map((r) => r.id)));
  const kept = rows.filter((r) => !stale.includes(r));
  const entries = kept.map(toEntry);
  const present = new Set(entries.map((e) => e.playerId));
  for (const p of players) {
    if (present.has(p.playerId)) continue;
    const lockedNow = isPlayerLocked(p.franchiseSmId, ctx.locks, now);
    const place = placeNewPlayer(entries, p.playerId, p.position);
    if (!place) continue; // no room: only possible with more than 12 on the roster
    entries.push(place);
    await tx.insert(lineupEntry).values({
      gameweekId,
      teamId,
      playerId: p.playerId,
      slot: place.slot,
      slotIndex: place.index,
      forcedLockAt: lockedNow ? now.toISOString() : null,
    });
  }
}

/** Ensures every team's lineup for every active gameweek (worker, each cycle). */
export async function ensureAllLineups(db: Db, seasonId: number, now: Date = new Date()) {
  const teams = await db.select({ id: team.id }).from(team).where(eq(team.seasonId, seasonId));
  for (const g of await activeGameweeks(db, seasonId)) {
    for (const t of teams) await inTx(db, (tx) => ensureLineup(tx, g.id, t.id, now));
  }
}

export interface LineupView {
  gameweek: GameweekRow;
  teamId: number;
  editable: boolean;
  entries: {
    playerId: number;
    name: string;
    imageUrl: string | null;
    position: PlayerPosition | null;
    franchiseSmId: string | null;
    inSquad: boolean;
    slot: Slot;
    index: number;
    locked: boolean;
    /** Joined after his fixture started: scores nothing this gameweek. */
    forcedLock: boolean;
    /** Half-points banked this gameweek (counts only if a starter). */
    points: number;
    /** This gameweek's fixtures for his franchise: start, status, and whether he's in the published XI. */
    fixtures: { fixtureId: number; startingAt: string; status: string; opponentSmId: string; xi: 'playing' | 'substitute' | 'out' | null }[];
  }[];
}

/** Points per player in a gameweek's (non-voided) fixtures, half-points. */
export async function gameweekPlayerPoints(db: Db, fixtures: readonly FixtureRow[], playerIds?: number[]): Promise<Map<number, number>> {
  const ids = fixtures.filter((f) => !f.voided).map((f) => f.sportmonksId);
  if (ids.length === 0) return new Map();
  const conds = [inArray(playerMatch.fixtureSmId, ids)];
  if (playerIds) {
    if (playerIds.length === 0) return new Map();
    conds.push(inArray(playerMatch.playerId, playerIds));
  }
  const rows = await db.select({ playerId: playerMatch.playerId, total: playerMatch.totalHalfPoints }).from(playerMatch).where(and(...conds));
  const out = new Map<number, number>();
  for (const r of rows) out.set(r.playerId, (out.get(r.playerId) ?? 0) + r.total);
  return out;
}

/** A team's lineup for a gameweek, created on first view if the gameweek is active. */
export async function getLineup(db: Db, teamId: number, gameweekId: number, now: Date = new Date()): Promise<LineupView> {
  const ctx = await gameweekContext(db, gameweekId);
  const active = (await activeGameweeks(db, ctx.gw.seasonId)).some((g) => g.id === gameweekId);
  if (active) await inTx(db, (tx) => ensureLineup(tx, gameweekId, teamId, now));
  const rows = await db
    .select({ e: lineupEntry, p: player, sp: seasonPlayer })
    .from(lineupEntry)
    .innerJoin(player, eq(player.id, lineupEntry.playerId))
    .leftJoin(seasonPlayer, and(eq(seasonPlayer.playerId, lineupEntry.playerId), eq(seasonPlayer.seasonId, ctx.gw.seasonId)))
    .where(and(eq(lineupEntry.gameweekId, gameweekId), eq(lineupEntry.teamId, teamId)));
  const points = await gameweekPlayerPoints(db, ctx.fixtures, rows.map((r) => r.e.playerId));
  const order: Slot[] = ['WK', 'BAT', 'ALL', 'BWL', 'FLEX', 'BENCH'];
  const entries = rows
    .map(({ e, p, sp }) => {
      const fr = sp?.franchiseSmId ?? null;
      const fxs = fr ? ctx.fixtures.filter((f) => f.localTeamSmId === fr || f.visitorTeamSmId === fr) : [];
      return {
        playerId: e.playerId,
        name: p.name,
        imageUrl: p.imageUrl,
        position: p.position,
        franchiseSmId: fr,
        inSquad: sp?.inSquad ?? false,
        slot: e.slot,
        index: e.slotIndex,
        locked: isPlayerLocked(fr, ctx.locks, now, e.forcedLockAt),
        forcedLock: e.forcedLockAt !== null,
        points: points.get(e.playerId) ?? 0,
        fixtures: fxs.map((f) => ({
          fixtureId: f.id,
          startingAt: f.startingAt,
          status: f.voided ? 'Postp.' : f.status,
          opponentSmId: f.localTeamSmId === fr ? f.visitorTeamSmId : f.localTeamSmId,
          xi: !f.xi || !p.sportmonksId
            ? null
            : f.xi.playing.includes(p.sportmonksId)
              ? ('playing' as const)
              : f.xi.substitutes.includes(p.sportmonksId)
                ? ('substitute' as const)
                : ('out' as const),
        })),
      };
    })
    .sort((a, b) => order.indexOf(a.slot) - order.indexOf(b.slot) || a.index - b.index);
  return { gameweek: ctx.gw, teamId, editable: active, entries };
}

async function requireTeamManager(db: Db, actor: Actor, teamId: number) {
  const [row] = await db.select({ t: team, leagueId: season.leagueId }).from(team).innerJoin(season, eq(season.id, team.seasonId)).where(eq(team.id, teamId));
  if (!row) throw new LeagueError(`No team ${teamId}`);
  const own = actor.kind === 'member' && row.t.memberId === actor.memberId;
  if (!own && !isCommissioner(actor, row.leagueId)) throw new PermissionError('That is not your team');
  return { team: row.t, leagueId: row.leagueId, own };
}

/**
 * Moves a player to a slot in a gameweek's lineup, swapping with whoever is there (spec §7.4). Both must be
 * unlocked. The commissioner can do this for any team (logged as a forced move, spec §13).
 */
export async function moveLineupPlayer(
  db: Db,
  actor: Actor,
  teamId: number,
  gameweekId: number,
  playerId: number,
  to: { slot: Slot; index: number },
  now: Date = new Date(),
) {
  const { team: t, leagueId, own } = await requireTeamManager(db, actor, teamId);
  return inTx(db, async (tx) => {
    const ctx = await gameweekContext(tx, gameweekId);
    if (ctx.gw.seasonId !== t.seasonId) throw new LeagueError('That gameweek is in another season');
    if (!(await activeGameweeks(tx, ctx.gw.seasonId)).some((g) => g.id === gameweekId)) {
      throw new LeagueError(`GW${ctx.gw.number} lineups can't be edited now`);
    }
    await ensureLineup(tx, gameweekId, teamId, now);
    const rows = await tx.select().from(lineupEntry).where(and(eq(lineupEntry.gameweekId, gameweekId), eq(lineupEntry.teamId, teamId)));
    const players = await rosterPlayers(tx, ctx.gw.seasonId, teamId);
    const info = new Map(
      players.map((p) => {
        const r = rows.find((x) => x.playerId === p.playerId);
        return [p.playerId, { playerId: p.playerId, position: p.position, locked: isPlayerLocked(p.franchiseSmId, ctx.locks, now, r?.forcedLockAt ?? null) }];
      }),
    );
    let next: LineupEntry[];
    try {
      next = movePlayer(rows.map(toEntry), info, playerId, to);
    } catch (e) {
      if (e instanceof LineupError) throw new LeagueError(e.message);
      throw e;
    }
    const changed = next.filter((e) => {
      const r = rows.find((x) => x.playerId === e.playerId)!;
      return r.slot !== e.slot || r.slotIndex !== e.index;
    });
    if (changed.length === 0) return;
    const ids = changed.map((e) => rows.find((x) => x.playerId === e.playerId)!.id);
    const forced = new Map(changed.map((e) => [e.playerId, rows.find((x) => x.playerId === e.playerId)!.forcedLockAt]));
    await tx.delete(lineupEntry).where(inArray(lineupEntry.id, ids));
    await tx.insert(lineupEntry).values(
      changed.map((e) => ({ gameweekId, teamId, playerId: e.playerId, slot: e.slot, slotIndex: e.index, forcedLockAt: forced.get(e.playerId) ?? null })),
    );
    if (!own) {
      const [p] = await tx.select({ name: player.name }).from(player).where(eq(player.id, playerId));
      await logActivity(tx, leagueId, actor, 'lineup_forced', `Commissioner moved ${p?.name ?? playerId} to ${to.slot} in ${t.name}'s GW${ctx.gw.number} lineup`, {
        teamId,
        gameweek: ctx.gw.number,
        playerId,
        to,
      });
    }
  });
}

/** Starters who score this gameweek (bench and players who joined after their fixture started don't, spec §7.4). */
export function scoringStarters<T extends { slot: Slot; forcedLockAt?: string | null; forcedLock?: boolean }>(entries: readonly T[]): T[] {
  return entries.filter((e) => isStarter(e.slot) && !e.forcedLockAt && !e.forcedLock);
}
