import { randomInt } from 'node:crypto';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { auction, auctionEvent, player, playerMatch, roster, season, seasonPlayer, team, type Db } from '@fc/db';
import {
  AuctionError, bid, createAuction, DEFAULT_AUCTION_CONFIG, editSale, maxBid, nominate, pause, resume, seededShuffle,
  setTimers, start, teamTotals, tick, undoLastSale, type AuctionState,
} from '@fc/rules';
import { LeagueError, PermissionError, requireCommissioner, type Actor } from './actor';
import { logActivity } from './activity';
import { getSeason } from './season';
import { inTx } from './tx';

export type AuctionCommand =
  | { type: 'start' }
  | { type: 'nominate'; playerId: number; amount: number }
  | { type: 'bid'; amount: number }
  | { type: 'pause' }
  | { type: 'resume' }
  | { type: 'timers'; nominationSeconds: number; bidSeconds: number }
  | { type: 'undo' }
  | { type: 'edit'; lot: number; playerId?: number; teamId?: number; price?: number };

const COMMISSIONER_COMMANDS = new Set(['start', 'pause', 'resume', 'timers', 'undo', 'edit']);

/**
 * Commissioner draft setup (spec §8, §13): randomizes the nomination order and the pre-results waiver tie-break
 * order (spec §9) from a seed, and sets the draft time and timers. Allowed until the auction starts.
 */
export async function setupAuction(
  db: Db,
  actor: Actor,
  seasonId: number,
  opts: { seed?: number; draftAt?: string | null; nominationSeconds?: number; bidSeconds?: number } = {},
) {
  const s = await getSeason(db, seasonId);
  requireCommissioner(actor, s.leagueId);
  return inTx(db, async (tx) => {
    const [existing] = await tx.select().from(auction).where(eq(auction.seasonId, seasonId));
    if (existing && (existing.state as unknown as AuctionState).status !== 'not_started') throw new LeagueError('The auction has already started');
    const teams = await tx.select().from(team).where(eq(team.seasonId, seasonId)).orderBy(asc(team.id));
    if (teams.some((t) => t.memberId === null)) throw new LeagueError('Assign every team to a manager first');
    const seed = opts.seed ?? randomInt(1, 2 ** 31 - 1);
    const ids = teams.map((t) => t.id);
    let state = createAuction(seededShuffle(ids, seed), DEFAULT_AUCTION_CONFIG);
    state = setTimers(state, opts.nominationSeconds ?? DEFAULT_AUCTION_CONFIG.nominationSeconds, opts.bidSeconds ?? DEFAULT_AUCTION_CONFIG.bidSeconds);
    const waiverTiebreak = seededShuffle(ids, seed ^ 0x5bd1e995);
    if (existing) await tx.update(auction).set({ state: state as never, seed, version: existing.version + 1 }).where(eq(auction.seasonId, seasonId));
    else await tx.insert(auction).values({ seasonId, state: state as never, seed, version: 1 });
    await tx.update(season).set({ draftAt: opts.draftAt ?? s.draftAt, waiverTiebreak }).where(eq(season.id, seasonId));
    const names = new Map(teams.map((t) => [t.id, t.name]));
    await logActivity(tx, s.leagueId, actor, 'draft_setup', `Draft order set (seed ${seed}): ${state.order.map((id) => names.get(id)).join(', ')}`, {
      seed,
      order: state.order,
      waiverTiebreak,
      draftAt: opts.draftAt ?? s.draftAt,
      nominationSeconds: state.config.nominationSeconds,
      bidSeconds: state.config.bidSeconds,
    });
    return state;
  });
}

export async function getAuction(db: Db, seasonId: number): Promise<{ state: AuctionState; version: number } | null> {
  const [a] = await db.select().from(auction).where(eq(auction.seasonId, seasonId));
  return a ? { state: a.state as unknown as AuctionState, version: a.version } : null;
}

async function teamForActor(tx: Db, actor: Actor, seasonId: number): Promise<number> {
  if (actor.kind !== 'member') throw new PermissionError('Only a manager can bid');
  const [t] = await tx.select().from(team).where(and(eq(team.seasonId, seasonId), eq(team.memberId, actor.memberId)));
  if (!t) throw new PermissionError("You don't manage a team this season");
  return t.id;
}

/** The available pool player with the most fantasy points last season (spec §8 auto-nomination). */
async function bestAvailable(tx: Db, seasonId: number, year: number, sold: Set<number>): Promise<number | null> {
  const rows = await tx
    .select({ playerId: seasonPlayer.playerId, pts: sql<number>`coalesce((select sum(${playerMatch.totalHalfPoints}) from ${playerMatch} where ${playerMatch.playerId} = ${seasonPlayer.playerId} and ${playerMatch.year} = ${year - 1}), -1000000)::int` })
    .from(seasonPlayer)
    .where(and(eq(seasonPlayer.seasonId, seasonId), eq(seasonPlayer.active, true)))
    .orderBy(sql`2 desc`, asc(seasonPlayer.playerId));
  return rows.find((r) => !sold.has(r.playerId))?.playerId ?? null;
}

/** Mirrors the auction's sales into `roster` rows acquired via the draft. */
async function syncDraftRosters(tx: Db, seasonId: number, state: AuctionState) {
  await tx.delete(roster).where(and(eq(roster.seasonId, seasonId), eq(roster.acquiredVia, 'draft')));
  if (state.sales.length) {
    await tx.insert(roster).values(state.sales.map((x) => ({ seasonId, teamId: x.teamId, playerId: x.playerId, acquiredAt: x.at, acquiredVia: 'draft' as const, price: x.price })));
  }
}

async function persist(
  tx: Db,
  s: { id: number; leagueId: number; year: number },
  actor: Actor,
  before: AuctionState,
  after: AuctionState,
  version: number,
  kind: string,
  payload: Record<string, unknown>,
) {
  await tx.update(auction).set({ state: after as never, version: version + 1, updatedAt: new Date().toISOString() }).where(eq(auction.seasonId, s.id));
  await tx.insert(auctionEvent).values({ seasonId: s.id, version: version + 1, actorEmail: actor.kind === 'member' ? actor.email : null, kind, payload });
  if (after.sales !== before.sales) await syncDraftRosters(tx, s.id, after);
  const names = new Map((await tx.select().from(team).where(eq(team.seasonId, s.id))).map((t) => [t.id, t.name]));
  const pname = async (id: number) => (await tx.select({ n: player.name }).from(player).where(eq(player.id, id)))[0]?.n ?? `#${id}`;
  for (const sale of after.sales.slice(before.sales.length)) {
    if (before.sales.length + 1 !== after.sales.length) break;
    await logActivity(tx, s.leagueId, actor, 'draft_sale', `${names.get(sale.teamId)} bought ${await pname(sale.playerId)} for ${sale.price}M${sale.auto ? ' (auto-nominated)' : ''}`, { ...sale });
  }
  if (after.status === 'complete' && before.status !== 'complete') {
    await tx.update(season).set({ draftCompletedAt: after.completedAt }).where(eq(season.id, s.id));
    await logActivity(tx, s.leagueId, actor, 'draft_complete', `The draft is complete: ${after.sales.length} players sold`, {});
  } else if (before.status === 'complete' && after.status !== 'complete') {
    await tx.update(season).set({ draftCompletedAt: null }).where(eq(season.id, s.id));
  }
  if (COMMISSIONER_COMMANDS.has(kind) && kind !== 'start') {
    const summary: Record<string, string> = {
      pause: 'Paused the draft',
      resume: 'Resumed the draft',
      timers: `Set draft timers: nomination ${after.config.nominationSeconds}s, bid ${after.config.bidSeconds}s`,
      undo: `Undid the last sale (${before.sales.at(-1) ? `${await pname(before.sales.at(-1)!.playerId)} to ${names.get(before.sales.at(-1)!.teamId)}` : ''})`,
      edit: `Edited sale of lot ${payload.lot}`,
    };
    await logActivity(tx, s.leagueId, actor, `draft_${kind}`, summary[kind]!, payload);
  } else if (kind === 'start') await logActivity(tx, s.leagueId, actor, 'draft_started', 'The draft started', {});
}

/**
 * Applies one command. Commands for a season run one at a time: the auction row is locked for the
 * transaction, so two simultaneous bids can never both win (spec §8).
 */
export async function auctionCommand(db: Db, actor: Actor, seasonId: number, cmd: AuctionCommand, now = new Date().toISOString()) {
  const s = await getSeason(db, seasonId);
  if (COMMISSIONER_COMMANDS.has(cmd.type)) requireCommissioner(actor, s.leagueId);
  return inTx(db, async (tx) => {
    const [row] = await tx.select().from(auction).where(eq(auction.seasonId, seasonId)).for('update');
    if (!row) throw new LeagueError('The draft has not been set up');
    const before = row.state as unknown as AuctionState;
    let after: AuctionState;
    try {
      switch (cmd.type) {
        case 'start':
          after = start(before, now);
          break;
        case 'nominate': {
          const teamId = await teamForActor(tx, actor, seasonId);
          const [sp] = await tx.select().from(seasonPlayer).where(and(eq(seasonPlayer.seasonId, seasonId), eq(seasonPlayer.playerId, cmd.playerId), eq(seasonPlayer.active, true)));
          if (!sp) throw new AuctionError('That player is not in the player pool');
          after = nominate(before, teamId, cmd.playerId, cmd.amount, now);
          break;
        }
        case 'bid':
          after = bid(before, await teamForActor(tx, actor, seasonId), cmd.amount, now);
          break;
        case 'pause':
          after = pause(before, now);
          break;
        case 'resume':
          after = resume(before, now);
          break;
        case 'timers':
          after = setTimers(before, cmd.nominationSeconds, cmd.bidSeconds);
          break;
        case 'undo':
          after = undoLastSale(before, now);
          break;
        case 'edit': {
          if (cmd.playerId !== undefined) {
            const [sp] = await tx.select().from(seasonPlayer).where(and(eq(seasonPlayer.seasonId, seasonId), eq(seasonPlayer.playerId, cmd.playerId)));
            if (!sp) throw new AuctionError('That player is not in the player pool');
          }
          const { type: _t, lot, ...patch } = cmd;
          after = editSale(before, lot, patch);
          break;
        }
      }
    } catch (e) {
      if (e instanceof AuctionError) throw new LeagueError(e.message);
      throw e;
    }
    await persist(tx, s, actor, before, after, row.version, cmd.type, { ...cmd });
    return { state: after, version: row.version + 1 };
  });
}

/** Advances the auction clock (the realtime server calls this a few times a second). Null if nothing changed. */
export async function auctionTick(db: Db, seasonId: number, now = new Date().toISOString()) {
  const s = await getSeason(db, seasonId);
  return inTx(db, async (tx) => {
    const [row] = await tx.select().from(auction).where(eq(auction.seasonId, seasonId)).for('update');
    if (!row) return null;
    const before = row.state as unknown as AuctionState;
    let pick: number | null = null;
    if (before.status === 'nominating' && before.nominationDeadline && now >= before.nominationDeadline) {
      pick = await bestAvailable(tx, seasonId, s.year, new Set(before.sales.map((x) => x.playerId)));
    }
    const after = tick(before, now, () => pick);
    if (after === before) return null;
    await persist(tx, s, { kind: 'system' }, before, after, row.version, after.sales.length > before.sales.length ? 'sold' : 'auto_nominate', {});
    return { state: after, version: row.version + 1 };
  });
}

/** After a restart, a running auction is paused so nobody loses a player to downtime; the commissioner resumes. */
export async function pauseIfRunning(db: Db, seasonId: number, now = new Date().toISOString()) {
  const a = await getAuction(db, seasonId);
  if (!a || (a.state.status !== 'nominating' && a.state.status !== 'bidding')) return null;
  return auctionCommand(db, { kind: 'system' }, seasonId, { type: 'pause' }, now);
}

/** Team summaries for the draft room. */
export async function auctionTeams(db: Db, seasonId: number, state: AuctionState) {
  const teams = await db.select().from(team).where(eq(team.seasonId, seasonId));
  const byId = new Map(teams.map((t) => [t.id, t]));
  return state.order.map((id) => ({
    teamId: id,
    name: byId.get(id)?.name ?? `Team ${id}`,
    memberId: byId.get(id)?.memberId ?? null,
    ...teamTotals(state, id),
    maxBid: maxBid(state, id),
  }));
}

/** Active rosters for a season: player id → team id. */
export async function rosterOwners(db: Db, seasonId: number): Promise<Map<number, number>> {
  const rows = await db.select({ playerId: roster.playerId, teamId: roster.teamId }).from(roster).where(and(eq(roster.seasonId, seasonId), isNull(roster.droppedAt)));
  return new Map(rows.map((r) => [r.playerId, r.teamId]));
}

