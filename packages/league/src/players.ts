import { and, eq, inArray, sql } from 'drizzle-orm';
import { franchise, player, playerMatch, season, seasonPlayer, type Db, type PlayerPosition } from '@fc/db';
import { mapPosition } from '@fc/rules';
import { LeagueError, requireCommissioner, type Actor } from './actor';
import { logActivity } from './activity';
import { getSeason } from './season';
import { inTx } from './tx';

export interface FranchiseInput { smTeamId: string; name: string; code: string | null; imageUrl: string | null }
export interface PlayerInput { sportmonksId: string; name: string; positionName: string | null; imageUrl: string | null }
/** A Cricsheet-only player (2008–2012, not linked to Sportmonks): id is the `cs:` id used in history rows. */
export interface CricsheetPlayerInput { cricsheetId: string; name: string }
export interface HistoryRowInput {
  playerKey: string; // Sportmonks id, or a `cs:` Cricsheet id
  fixtureSmId: string;
  year: number;
  startingAt: string;
  round: string | null;
  matchNumber: number | null;
  teamSmId: string;
  opponentSmId: string | null;
  totalHalfPoints: number;
  rulesVersion: string;
  stats: Record<string, unknown>;
  components: unknown[];
  flags: unknown[];
}

const CHUNK = 500;
async function chunked<T>(items: T[], fn: (chunk: T[]) => Promise<unknown>) {
  for (let i = 0; i < items.length; i += CHUNK) await fn(items.slice(i, i + CHUNK));
}

export async function upsertFranchises(tx: Db, franchises: FranchiseInput[]) {
  await chunked(franchises, (c) =>
    tx.insert(franchise).values(c).onConflictDoUpdate({
      target: franchise.smTeamId,
      set: { name: sql`excluded.name`, code: sql`excluded.code`, imageUrl: sql`coalesce(excluded.image_url, ${franchise.imageUrl})` },
    }),
  );
}

/**
 * Upserts Sportmonks players. Name and photo follow the source; the Sportmonks position label is stored, and the
 * league position is re-derived from it unless the commissioner has overridden it.
 */
export async function upsertPlayers(tx: Db, players: PlayerInput[]) {
  await chunked(players, (c) =>
    tx
      .insert(player)
      .values(c.map((p) => ({ sportmonksId: p.sportmonksId, name: p.name, smPositionName: p.positionName, position: mapPosition(p.positionName), imageUrl: p.imageUrl })))
      .onConflictDoUpdate({
        target: player.sportmonksId,
        set: {
          name: sql`excluded.name`,
          smPositionName: sql`coalesce(excluded.sm_position_name, ${player.smPositionName})`,
          imageUrl: sql`coalesce(excluded.image_url, ${player.imageUrl})`,
          position: sql`case when ${player.positionOverridden} then ${player.position} else coalesce(excluded.position, ${player.position}) end`,
        },
      }),
  );
}

async function playerIdsByKey(tx: Db): Promise<Map<string, number>> {
  const rows = await tx.select({ id: player.id, sm: player.sportmonksId, cs: player.cricsheetId }).from(player);
  const m = new Map<string, number>();
  for (const r of rows) {
    if (r.sm) m.set(r.sm, r.id);
    if (r.cs) m.set(r.cs, r.id);
  }
  return m;
}

/**
 * Loads scored IPL history (spec §12.1) from `sm:build-history`/`cs:import` output. Idempotent: rows are
 * keyed by player and fixture and replaced on reload. Logged once.
 */
export async function loadHistory(
  db: Db,
  actor: Actor,
  leagueId: number,
  input: { franchises: FranchiseInput[]; players: PlayerInput[]; cricsheetPlayers: CricsheetPlayerInput[]; rows: HistoryRowInput[] },
) {
  requireCommissioner(actor, leagueId);
  return inTx(db, async (tx) => {
    await upsertFranchises(tx, input.franchises);
    await upsertPlayers(tx, input.players);
    await chunked(input.cricsheetPlayers, (c) =>
      tx.insert(player).values(c.map((p) => ({ cricsheetId: p.cricsheetId, name: p.name }))).onConflictDoUpdate({
        target: player.cricsheetId,
        set: { name: sql`excluded.name` },
      }),
    );
    const ids = await playerIdsByKey(tx);
    // Players seen in history but missing from the directory still get a row, named by id.
    const missing = [...new Set(input.rows.map((r) => r.playerKey).filter((k) => !ids.has(k)))];
    if (missing.length) {
      await chunked(missing, (c) =>
        tx.insert(player).values(c.map((k) => (k.startsWith('cs:') ? { cricsheetId: k, name: k } : { sportmonksId: k, name: `Player ${k}` }))).onConflictDoNothing(),
      );
      for (const [k, v] of await playerIdsByKey(tx)) ids.set(k, v);
    }
    await chunked(input.rows, (c) =>
      tx
        .insert(playerMatch)
        .values(c.map(({ playerKey, ...r }) => ({ ...r, playerId: ids.get(playerKey)!, final: true })))
        .onConflictDoUpdate({
          target: [playerMatch.playerId, playerMatch.fixtureSmId],
          set: {
            year: sql`excluded.year`,
            startingAt: sql`excluded.starting_at`,
            round: sql`excluded.round`,
            matchNumber: sql`excluded.match_number`,
            teamSmId: sql`excluded.team_sm_id`,
            opponentSmId: sql`excluded.opponent_sm_id`,
            totalHalfPoints: sql`excluded.total_half_points`,
            rulesVersion: sql`excluded.rules_version`,
            stats: sql`excluded.stats`,
            components: sql`excluded.components`,
            flags: sql`excluded.flags`,
          },
        }),
    );
    const years = [...new Set(input.rows.map((r) => r.year))].sort();
    await logActivity(tx, leagueId, actor, 'history_loaded', `Loaded ${input.rows.length} player-matches (${years[0] ?? '-'}–${years.at(-1) ?? '-'})`, {
      rows: input.rows.length,
      players: input.players.length + input.cricsheetPlayers.length,
      years,
    });
    return { rows: input.rows.length, missingPlayers: missing.length };
  });
}

export interface SquadInput { teamSmId: string; franchise: FranchiseInput | null; players: PlayerInput[] }

/**
 * Daily squad sync (spec §7.3): upserts the season pool from the season squads. A player new to the pool is
 * recorded with `first_seen_at = now` (the waiver clock in M4 starts there). A pool player missing from every
 * squad is marked "not in squad" but stays in the pool. Manually added players are never touched.
 */
export async function syncSquads(db: Db, actor: Actor, seasonId: number, squads: SquadInput[], now = new Date()) {
  const s = await getSeason(db, seasonId);
  requireCommissioner(actor, s.leagueId);
  const at = now.toISOString();
  return inTx(db, async (tx) => {
    await upsertFranchises(tx, squads.flatMap((q) => (q.franchise ? [q.franchise] : [])));
    const all = squads.flatMap((q) => q.players.map((p) => ({ ...p, teamSmId: q.teamSmId })));
    await upsertPlayers(tx, all);
    const ids = await playerIdsByKey(tx);
    const existing = new Map(
      (await tx.select().from(seasonPlayer).where(eq(seasonPlayer.seasonId, seasonId))).map((r) => [r.playerId, r]),
    );
    const seen = new Set<number>();
    const added: string[] = [];
    const moved: string[] = [];
    for (const p of all) {
      const playerId = ids.get(p.sportmonksId)!;
      if (seen.has(playerId)) continue; // listed by two squads: first wins
      seen.add(playerId);
      const cur = existing.get(playerId);
      if (!cur) {
        await tx.insert(seasonPlayer).values({ seasonId, playerId, franchiseSmId: p.teamSmId, inSquad: true, firstSeenAt: at, lastSeenAt: at });
        added.push(p.name);
      } else {
        if (cur.franchiseSmId !== p.teamSmId || !cur.inSquad) moved.push(p.name);
        await tx.update(seasonPlayer).set({ franchiseSmId: p.teamSmId, inSquad: true, lastSeenAt: at }).where(eq(seasonPlayer.id, cur.id));
      }
    }
    const manual = new Set(
      (await tx.select({ id: player.id }).from(player).where(eq(player.manual, true))).map((r) => r.id),
    );
    const left = [...existing.values()].filter((r) => r.inSquad && !seen.has(r.playerId) && !manual.has(r.playerId));
    if (left.length) {
      await tx.update(seasonPlayer).set({ inSquad: false }).where(inArray(seasonPlayer.id, left.map((r) => r.id)));
    }
    const summary = `Squad sync: ${added.length} new, ${moved.length} changed team, ${left.length} left their squad`;
    await logActivity(tx, s.leagueId, actor, 'squads_synced', summary, {
      added: added.slice(0, 100),
      moved: moved.slice(0, 100),
      leftPlayerIds: left.map((r) => r.playerId),
    });
    return { added: added.length, moved: moved.length, left: left.length };
  });
}

async function playerWithLeagueCheck(tx: Db, playerId: number) {
  const [p] = await tx.select().from(player).where(eq(player.id, playerId));
  if (!p) throw new LeagueError(`No player ${playerId}`);
  return p;
}

/** Commissioner override of a player's position (spec §7.2), or back to the Sportmonks mapping with null. */
export async function setPlayerPosition(db: Db, actor: Actor, leagueId: number, playerId: number, position: PlayerPosition | null) {
  requireCommissioner(actor, leagueId);
  return inTx(db, async (tx) => {
    const p = await playerWithLeagueCheck(tx, playerId);
    const next = position ?? mapPosition(p.smPositionName);
    await tx.update(player).set({ position: next, positionOverridden: position !== null }).where(eq(player.id, playerId));
    await logActivity(tx, leagueId, actor, 'player_position_set', `${p.name}: ${p.position ?? 'none'} → ${next ?? 'none'}${position === null ? ' (Sportmonks)' : ''}`, {
      playerId,
      from: p.position,
      to: next,
    });
  });
}

/** Commissioner adds a player Sportmonks doesn't have yet (spec §7.3). */
export async function addPlayerManually(
  db: Db,
  actor: Actor,
  seasonId: number,
  input: { name: string; position: PlayerPosition; franchiseSmId: string | null },
  now = new Date(),
) {
  const s = await getSeason(db, seasonId);
  requireCommissioner(actor, s.leagueId);
  const name = input.name.trim();
  if (!name) throw new LeagueError('A player needs a name');
  return inTx(db, async (tx) => {
    const [p] = await tx.insert(player).values({ name, position: input.position, positionOverridden: true, manual: true }).returning();
    await tx.insert(seasonPlayer).values({ seasonId, playerId: p!.id, franchiseSmId: input.franchiseSmId, inSquad: true, firstSeenAt: now.toISOString(), lastSeenAt: now.toISOString() });
    await logActivity(tx, s.leagueId, actor, 'player_added', `Added ${name} (${input.position}) by hand`, { playerId: p!.id });
    return p!;
  });
}

/** Deactivate (remove from the pool) or reactivate a player for the season. */
export async function setPlayerActive(db: Db, actor: Actor, seasonId: number, playerId: number, active: boolean) {
  const s = await getSeason(db, seasonId);
  requireCommissioner(actor, s.leagueId);
  return inTx(db, async (tx) => {
    const p = await playerWithLeagueCheck(tx, playerId);
    const [row] = await tx.select().from(seasonPlayer).where(and(eq(seasonPlayer.seasonId, seasonId), eq(seasonPlayer.playerId, playerId)));
    if (!row) {
      if (!active) throw new LeagueError(`${p.name} is not in the ${s.year} pool`);
      await tx.insert(seasonPlayer).values({ seasonId, playerId, inSquad: false, active: true });
    } else await tx.update(seasonPlayer).set({ active }).where(eq(seasonPlayer.id, row.id));
    await logActivity(tx, s.leagueId, actor, active ? 'player_activated' : 'player_deactivated', `${active ? 'Activated' : 'Deactivated'} ${p.name}`, { playerId });
  });
}

/**
 * Links a manually added player to his Sportmonks id (spec §7.3, data cleanup only). If the sync already created
 * a separate row for that id, its history and pool rows move to the manual player and the duplicate is removed.
 */
export async function linkPlayer(db: Db, actor: Actor, leagueId: number, playerId: number, sportmonksId: string) {
  requireCommissioner(actor, leagueId);
  const smId = sportmonksId.trim();
  if (!/^\d+$/.test(smId)) throw new LeagueError('A Sportmonks id is a number');
  return inTx(db, async (tx) => {
    const p = await playerWithLeagueCheck(tx, playerId);
    if (!p.manual) throw new LeagueError(`${p.name} was not added by hand`);
    if (p.sportmonksId) throw new LeagueError(`${p.name} is already linked to ${p.sportmonksId}`);
    const [dup] = await tx.select().from(player).where(eq(player.sportmonksId, smId));
    if (dup) {
      const mine = new Set((await tx.select({ f: playerMatch.fixtureSmId }).from(playerMatch).where(eq(playerMatch.playerId, p.id))).map((r) => r.f));
      for (const m of await tx.select().from(playerMatch).where(eq(playerMatch.playerId, dup.id))) {
        if (!mine.has(m.fixtureSmId)) await tx.update(playerMatch).set({ playerId: p.id }).where(eq(playerMatch.id, m.id));
      }
      await tx.delete(playerMatch).where(eq(playerMatch.playerId, dup.id));
      const mySeasons = new Set((await tx.select({ s: seasonPlayer.seasonId }).from(seasonPlayer).where(eq(seasonPlayer.playerId, p.id))).map((r) => r.s));
      for (const sp of await tx.select().from(seasonPlayer).where(eq(seasonPlayer.playerId, dup.id))) {
        if (mySeasons.has(sp.seasonId)) {
          await tx.update(seasonPlayer).set({ franchiseSmId: sp.franchiseSmId, inSquad: sp.inSquad }).where(and(eq(seasonPlayer.playerId, p.id), eq(seasonPlayer.seasonId, sp.seasonId)));
          await tx.delete(seasonPlayer).where(eq(seasonPlayer.id, sp.id));
        } else await tx.update(seasonPlayer).set({ playerId: p.id }).where(eq(seasonPlayer.id, sp.id));
      }
      await tx.delete(player).where(eq(player.id, dup.id));
    }
    await tx.update(player).set({ sportmonksId: smId, imageUrl: dup?.imageUrl ?? p.imageUrl, smPositionName: dup?.smPositionName ?? null }).where(eq(player.id, p.id));
    await logActivity(tx, leagueId, actor, 'player_linked', `Linked ${p.name} to Sportmonks player ${smId}`, { playerId: p.id, sportmonksId: smId, mergedPlayerId: dup?.id ?? null });
  });
}

export async function seasonYear(db: Db, seasonId: number) {
  const [s] = await db.select({ year: season.year }).from(season).where(eq(season.id, seasonId));
  return s?.year ?? null;
}
