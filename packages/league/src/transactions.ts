import { and, asc, desc, eq, inArray, isNotNull, isNull, or } from 'drizzle-orm';
import {
  fixture, gameweek, lineupEntry, member, player, roster, season, seasonPlayer, team, trade, waiverClaim, type Db,
} from '@fc/db';
import { franchiseLockTimes, isPlayerLocked, liveFixture, orderClaims, tradeEarliestRun, waiverClearsAt, waiverPriority } from '@fc/rules';
import { isCommissioner, LeagueError, PermissionError, type Actor } from './actor';
import { logActivity } from './activity';
import { seasonStandings } from './live';
import { getSeason } from './season';
import { inTx } from './tx';

export const ROSTER_LIMIT = 12;
export const FAAB_BUDGET = 100;

type Season = typeof season.$inferSelect;
type Team = typeof team.$inferSelect;

async function teamWithSeason(tx: Db, teamId: number): Promise<{ team: Team; season: Season }> {
  const [row] = await tx.select({ t: team, s: season }).from(team).innerJoin(season, eq(season.id, team.seasonId)).where(eq(team.id, teamId));
  if (!row) throw new LeagueError(`No team ${teamId}`);
  return { team: row.t, season: row.s };
}

/** The actor manages this team, or is the commissioner (who may act for any team, logged). */
function requireTeamActor(actor: Actor, t: Team, leagueId: number): { own: boolean } {
  const own = actor.kind === 'member' && t.memberId === actor.memberId;
  if (!own && !isCommissioner(actor, leagueId)) throw new PermissionError('That is not your team');
  return { own };
}

async function playerName(tx: Db, playerId: number) {
  const [p] = await tx.select({ name: player.name }).from(player).where(eq(player.id, playerId));
  return p?.name ?? `Player ${playerId}`;
}

/** Players locked in any gameweek that hasn't closed (spec §7.4), at `now`. */
export async function lockedPlayerIds(tx: Db, seasonId: number, now: Date): Promise<Set<number>> {
  const gws = await tx.select().from(gameweek).where(and(eq(gameweek.seasonId, seasonId), inArray(gameweek.state, ['upcoming', 'live', 'awaiting_close'])));
  if (gws.length === 0) return new Set();
  const sps = await tx.select({ playerId: seasonPlayer.playerId, fr: seasonPlayer.franchiseSmId }).from(seasonPlayer).where(eq(seasonPlayer.seasonId, seasonId));
  const out = new Set<number>();
  for (const g of gws) {
    const fxs = await tx.select().from(fixture).where(eq(fixture.gameweekId, g.id));
    const locks = franchiseLockTimes(fxs.map(liveFixture));
    for (const sp of sps) if (isPlayerLocked(sp.fr, locks, now)) out.add(sp.playerId);
    const forced = await tx.select({ playerId: lineupEntry.playerId }).from(lineupEntry).where(and(eq(lineupEntry.gameweekId, g.id), isNotNull(lineupEntry.forcedLockAt)));
    for (const f of forced) out.add(f.playerId);
  }
  return out;
}

async function activeRoster(tx: Db, seasonId: number, teamId: number) {
  return tx.select().from(roster).where(and(eq(roster.seasonId, seasonId), eq(roster.teamId, teamId), isNull(roster.droppedAt)));
}

export type Availability =
  | { kind: 'rostered'; teamId: number; dropQueued: boolean }
  | { kind: 'waivers'; until: string }
  | { kind: 'free_agent' }
  | { kind: 'unavailable'; reason: string };

/** Each pool player's availability (spec §9): rostered, on waivers until a run, or a free agent. */
export async function playerAvailability(db: Db, seasonId: number, now: Date = new Date(), playerIds?: number[]): Promise<Map<number, Availability>> {
  const s = await getSeason(db, seasonId);
  const pool = await db
    .select({ playerId: seasonPlayer.playerId, active: seasonPlayer.active, firstSeenAt: seasonPlayer.firstSeenAt })
    .from(seasonPlayer)
    .where(playerIds ? and(eq(seasonPlayer.seasonId, seasonId), inArray(seasonPlayer.playerId, playerIds.length ? playerIds : [-1])) : eq(seasonPlayer.seasonId, seasonId));
  const rows = await db.select().from(roster).where(eq(roster.seasonId, seasonId)).orderBy(asc(roster.id));
  const active = new Map<number, typeof rows[number]>();
  const lastDrop = new Map<number, string>();
  for (const r of rows) {
    if (r.droppedAt === null) active.set(r.playerId, r);
    else if (!lastDrop.has(r.playerId) || lastDrop.get(r.playerId)! < r.droppedAt) lastDrop.set(r.playerId, r.droppedAt);
  }
  const out = new Map<number, Availability>();
  for (const p of pool) {
    const r = active.get(p.playerId);
    if (r) {
      out.set(p.playerId, { kind: 'rostered', teamId: r.teamId, dropQueued: r.dropQueuedAt !== null });
      continue;
    }
    if (!p.active) {
      out.set(p.playerId, { kind: 'unavailable', reason: 'Deactivated by the commissioner' });
      continue;
    }
    const until = waiverClearsAt({ draftCompletedAt: s.draftCompletedAt, firstSeenAt: p.firstSeenAt, lastDroppedAt: lastDrop.get(p.playerId) ?? null });
    if (!until) out.set(p.playerId, { kind: 'unavailable', reason: 'The draft hasn’t finished' });
    else if (until.getTime() > now.getTime()) out.set(p.playerId, { kind: 'waivers', until: until.toISOString() });
    else out.set(p.playerId, { kind: 'free_agent' });
  }
  return out;
}

/** Releases a roster row now (or at `at`). */
async function release(tx: Db, rosterId: number, at: string) {
  await tx.update(roster).set({ droppedAt: at, dropQueuedAt: null }).where(eq(roster.id, rosterId));
}

/**
 * Checks a named drop: on the team's active roster, not already leaving, and unlocked. Returns its roster row.
 */
async function checkDrop(tx: Db, seasonId: number, teamId: number, dropPlayerId: number, locked: Set<number>) {
  const [r] = await tx.select().from(roster).where(and(eq(roster.seasonId, seasonId), eq(roster.teamId, teamId), eq(roster.playerId, dropPlayerId), isNull(roster.droppedAt)));
  if (!r) throw new LeagueError(`${await playerName(tx, dropPlayerId)} isn't on that roster`);
  if (r.dropQueuedAt) throw new LeagueError(`${await playerName(tx, dropPlayerId)} already has a drop queued`);
  if (locked.has(dropPlayerId)) throw new LeagueError(`${await playerName(tx, dropPlayerId)} is locked; drop someone who isn't`);
  return r;
}

function requireDraftDone(s: Season) {
  if (!s.draftCompletedAt) throw new LeagueError('Adds open after the auction draft');
}

/** Free agency (spec §9): adds an unrostered free agent at once. A full roster must name an unlocked drop. */
export async function addFreeAgent(db: Db, actor: Actor, teamId: number, playerId: number, dropPlayerId: number | null, now: Date = new Date()) {
  const { team: t, season: s } = await teamWithSeason(db, teamId);
  requireTeamActor(actor, t, s.leagueId);
  requireDraftDone(s);
  return inTx(db, async (tx) => {
    const avail = (await playerAvailability(tx, s.id, now, [playerId])).get(playerId);
    if (!avail) throw new LeagueError('That player is not in the pool');
    if (avail.kind === 'rostered') throw new LeagueError('That player is on a roster');
    if (avail.kind === 'waivers') throw new LeagueError('That player is on waivers: put in a claim');
    if (avail.kind === 'unavailable') throw new LeagueError(avail.reason);
    const at = now.toISOString();
    const current = await activeRoster(tx, s.id, teamId);
    let dropName: string | null = null;
    if (dropPlayerId !== null) {
      const r = await checkDrop(tx, s.id, teamId, dropPlayerId, await lockedPlayerIds(tx, s.id, now));
      await release(tx, r.id, at);
      dropName = await playerName(tx, dropPlayerId);
    } else if (current.length >= ROSTER_LIMIT) {
      throw new LeagueError('Your roster is full: choose a player to drop');
    }
    await tx.insert(roster).values({ seasonId: s.id, teamId, playerId, acquiredAt: at, acquiredVia: 'free_agent' });
    const name = await playerName(tx, playerId);
    await logActivity(tx, s.leagueId, actor, 'free_agent_added', `${t.name} added ${name}${dropName ? `, dropped ${dropName}` : ''}`, { teamId, playerId, dropPlayerId });
  });
}

/**
 * Drops a player (spec §7.4): at once if unlocked; queued if locked, taking effect at the first daily run after
 * every gameweek he's locked in has closed.
 */
export async function dropPlayer(db: Db, actor: Actor, teamId: number, playerId: number, now: Date = new Date()) {
  const { team: t, season: s } = await teamWithSeason(db, teamId);
  requireTeamActor(actor, t, s.leagueId);
  return inTx(db, async (tx) => {
    const [r] = await tx.select().from(roster).where(and(eq(roster.seasonId, s.id), eq(roster.teamId, teamId), eq(roster.playerId, playerId), isNull(roster.droppedAt)));
    if (!r) throw new LeagueError('That player is not on this roster');
    if (r.dropQueuedAt) throw new LeagueError('His drop is already queued');
    if (await inPendingTrade(tx, s.id, playerId)) throw new LeagueError('He is in a pending trade; cancel it first');
    const name = await playerName(tx, playerId);
    const at = now.toISOString();
    if ((await lockedPlayerIds(tx, s.id, now)).has(playerId)) {
      await tx.update(roster).set({ dropQueuedAt: at }).where(eq(roster.id, r.id));
      await logActivity(tx, s.leagueId, actor, 'drop_queued', `${t.name} will drop ${name} once his gameweek closes`, { teamId, playerId });
      return { queued: true };
    }
    await release(tx, r.id, at);
    await logActivity(tx, s.leagueId, actor, 'player_dropped', `${t.name} dropped ${name}`, { teamId, playerId });
    return { queued: false };
  });
}

export async function cancelQueuedDrop(db: Db, actor: Actor, teamId: number, playerId: number) {
  const { team: t, season: s } = await teamWithSeason(db, teamId);
  requireTeamActor(actor, t, s.leagueId);
  return inTx(db, async (tx) => {
    const [r] = await tx.select().from(roster).where(and(eq(roster.seasonId, s.id), eq(roster.teamId, teamId), eq(roster.playerId, playerId), isNull(roster.droppedAt), isNotNull(roster.dropQueuedAt)));
    if (!r) throw new LeagueError('No queued drop for that player');
    await tx.update(roster).set({ dropQueuedAt: null }).where(eq(roster.id, r.id));
    await logActivity(tx, s.leagueId, actor, 'drop_cancelled', `${t.name} kept ${await playerName(tx, playerId)}`, { teamId, playerId });
  });
}

/** A blind FAAB claim on a player on waivers (spec §9). Private to the team until it processes. */
export async function submitClaim(db: Db, actor: Actor, teamId: number, playerId: number, bid: number, dropPlayerId: number | null, now: Date = new Date()) {
  const { team: t, season: s } = await teamWithSeason(db, teamId);
  requireTeamActor(actor, t, s.leagueId);
  requireDraftDone(s);
  if (!Number.isInteger(bid) || bid < 0) throw new LeagueError('Bids are whole millions, 0 or more');
  if (bid > t.faab) throw new LeagueError(`You have ${t.faab}M FAAB left`);
  return inTx(db, async (tx) => {
    const avail = (await playerAvailability(tx, s.id, now, [playerId])).get(playerId);
    if (avail?.kind !== 'waivers') throw new LeagueError(avail?.kind === 'free_agent' ? 'He is a free agent: add him directly' : 'That player is not on waivers');
    if (dropPlayerId !== null) {
      const [r] = await tx.select().from(roster).where(and(eq(roster.seasonId, s.id), eq(roster.teamId, teamId), eq(roster.playerId, dropPlayerId), isNull(roster.droppedAt)));
      if (!r) throw new LeagueError('The drop must be on your roster');
      if (r.dropQueuedAt) throw new LeagueError('That player already has a drop queued');
    }
    const [dup] = await tx.select().from(waiverClaim).where(and(eq(waiverClaim.teamId, teamId), eq(waiverClaim.playerId, playerId), eq(waiverClaim.status, 'pending')));
    if (dup) {
      await tx.update(waiverClaim).set({ bid, dropPlayerId }).where(eq(waiverClaim.id, dup.id));
      return dup.id;
    }
    const [c] = await tx.insert(waiverClaim).values({ seasonId: s.id, teamId, playerId, bid, dropPlayerId, createdAt: now.toISOString() }).returning();
    return c!.id;
  });
}

export async function cancelClaim(db: Db, actor: Actor, claimId: number) {
  const [c] = await db.select().from(waiverClaim).where(eq(waiverClaim.id, claimId));
  if (!c) throw new LeagueError('No such claim');
  const { team: t, season: s } = await teamWithSeason(db, c.teamId);
  requireTeamActor(actor, t, s.leagueId);
  if (c.status !== 'pending') throw new LeagueError('That claim has already processed');
  await db.update(waiverClaim).set({ status: 'cancelled', processedAt: new Date().toISOString() }).where(eq(waiverClaim.id, claimId));
}

async function inPendingTrade(tx: Db, seasonId: number, playerId: number) {
  const open = await tx.select().from(trade).where(and(eq(trade.seasonId, seasonId), inArray(trade.status, ['proposed', 'accepted'])));
  return open.some((t) => t.players.some((p) => p.playerId === playerId) || t.drops.some((d) => d.playerId === playerId));
}

/** The trade deadline (spec §10.1): the first fixture of GW9 locking. Null if there's no GW9. */
export async function tradeDeadline(tx: Db, seasonId: number): Promise<Date | null> {
  const [g9] = await tx.select().from(gameweek).where(and(eq(gameweek.seasonId, seasonId), eq(gameweek.number, 9)));
  if (!g9) return null;
  const fxs = await tx.select().from(fixture).where(eq(fixture.gameweekId, g9.id));
  const times = [...franchiseLockTimes(fxs.map(liveFixture)).values()];
  return times.length ? new Date(Math.min(...times)) : null;
}

export interface TradeProposal {
  proposerTeamId: number;
  receiverTeamId: number;
  /** Players the proposer sends. */
  give: number[];
  /** Players the proposer asks for. */
  get: number[];
  faabGive: number;
  faabGet: number;
  /** The proposer's drops, needed if it would go over 12. */
  drops: number[];
}

/** Checks rosters, drops, FAAB and roster sizes for a trade as it stands now. Throws a LeagueError. */
async function validateTrade(
  tx: Db,
  seasonId: number,
  t: { proposerTeamId: number; receiverTeamId: number; players: { playerId: number; fromTeamId: number }[]; drops: { playerId: number; teamId: number }[]; faabFromProposer: number; faabFromReceiver: number },
  opts: { ignoreTradeId?: number; checkReceiverDrops: boolean },
) {
  const [a, b] = await Promise.all([teamWithSeason(tx, t.proposerTeamId), teamWithSeason(tx, t.receiverTeamId)]);
  for (const [faab, tm] of [[t.faabFromProposer, a.team], [t.faabFromReceiver, b.team]] as const) {
    if (!Number.isInteger(faab) || faab < 0) throw new LeagueError('FAAB in trades is whole millions, 0 or more');
    if (faab > tm.faab) throw new LeagueError(`${tm.name} has only ${tm.faab}M FAAB`);
  }
  if (t.players.length === 0 && t.faabFromProposer === 0 && t.faabFromReceiver === 0) throw new LeagueError('A trade needs at least one player or some FAAB');
  const open = (await tx.select().from(trade).where(and(eq(trade.seasonId, seasonId), inArray(trade.status, ['proposed', 'accepted'])))).filter((x) => x.id !== opts.ignoreTradeId);
  const sizes = new Map<number, number>();
  for (const teamId of [t.proposerTeamId, t.receiverTeamId]) {
    const rows = await activeRoster(tx, seasonId, teamId);
    for (const p of t.players.filter((x) => x.fromTeamId === teamId)) {
      const r = rows.find((x) => x.playerId === p.playerId);
      if (!r) throw new LeagueError(`${await playerName(tx, p.playerId)} isn't on that roster any more`);
      if (r.dropQueuedAt) throw new LeagueError(`${await playerName(tx, p.playerId)} has a queued drop`);
    }
    for (const d of t.drops.filter((x) => x.teamId === teamId)) {
      const r = rows.find((x) => x.playerId === d.playerId);
      if (!r) throw new LeagueError(`The drop ${await playerName(tx, d.playerId)} isn't on that roster`);
      if (r.dropQueuedAt) throw new LeagueError(`${await playerName(tx, d.playerId)} has a queued drop`);
      if (t.players.some((p) => p.playerId === d.playerId)) throw new LeagueError('A traded player can’t also be a drop');
    }
    const ins = t.players.filter((x) => x.fromTeamId !== teamId).length;
    const outs = t.players.filter((x) => x.fromTeamId === teamId).length + t.drops.filter((x) => x.teamId === teamId).length;
    sizes.set(teamId, rows.length + ins - outs);
  }
  for (const p of [...t.players.map((x) => x.playerId), ...t.drops.map((x) => x.playerId)]) {
    if (open.some((x) => x.players.some((y) => y.playerId === p) || x.drops.some((y) => y.playerId === p))) {
      throw new LeagueError(`${await playerName(tx, p)} is already in another pending trade`);
    }
  }
  if ((sizes.get(t.proposerTeamId) ?? 0) > ROSTER_LIMIT) throw new LeagueError(`${a.team.name} would have more than 12 players: name drops`);
  if (opts.checkReceiverDrops && (sizes.get(t.receiverTeamId) ?? 0) > ROSTER_LIMIT) throw new LeagueError(`${b.team.name} would have more than 12 players: name drops`);
}

export async function proposeTrade(db: Db, actor: Actor, p: TradeProposal, now: Date = new Date()) {
  const { team: t, season: s } = await teamWithSeason(db, p.proposerTeamId);
  requireTeamActor(actor, t, s.leagueId);
  requireDraftDone(s);
  if (p.proposerTeamId === p.receiverTeamId) throw new LeagueError('Pick another team');
  return inTx(db, async (tx) => {
    const { season: s2 } = await teamWithSeason(tx, p.receiverTeamId);
    if (s2.id !== s.id) throw new LeagueError('That team is in another season');
    const deadline = await tradeDeadline(tx, s.id);
    if (deadline && now.getTime() >= deadline.getTime()) throw new LeagueError('The trade deadline has passed');
    const row = {
      proposerTeamId: p.proposerTeamId,
      receiverTeamId: p.receiverTeamId,
      players: [...p.give.map((id) => ({ playerId: id, fromTeamId: p.proposerTeamId })), ...p.get.map((id) => ({ playerId: id, fromTeamId: p.receiverTeamId }))],
      drops: p.drops.map((id) => ({ playerId: id, teamId: p.proposerTeamId })),
      faabFromProposer: p.faabGive,
      faabFromReceiver: p.faabGet,
    };
    await validateTrade(tx, s.id, row, { checkReceiverDrops: false });
    const [tr] = await tx.insert(trade).values({ seasonId: s.id, ...row, proposedAt: now.toISOString() }).returning();
    const [other] = await tx.select().from(team).where(eq(team.id, p.receiverTeamId));
    await logActivity(tx, s.leagueId, actor, 'trade_proposed', `${t.name} proposed a trade to ${other!.name}`, { tradeId: tr!.id });
    return tr!.id;
  });
}

/** The receiving manager accepts (naming any drops they need) or rejects. Acceptance must beat the deadline. */
export async function respondToTrade(db: Db, actor: Actor, tradeId: number, accept: boolean, drops: number[] = [], now: Date = new Date()) {
  return inTx(db, async (tx) => {
    const [tr] = await tx.select().from(trade).where(eq(trade.id, tradeId)).for('update');
    if (!tr) throw new LeagueError('No such trade');
    const { team: recv, season: s } = await teamWithSeason(tx, tr.receiverTeamId);
    requireTeamActor(actor, recv, s.leagueId);
    if (tr.status !== 'proposed') throw new LeagueError(`That trade is ${tr.status}`);
    const at = now.toISOString();
    if (!accept) {
      await tx.update(trade).set({ status: 'rejected', resolvedAt: at }).where(eq(trade.id, tradeId));
      await logActivity(tx, s.leagueId, actor, 'trade_rejected', `${recv.name} rejected a trade`, { tradeId });
      return;
    }
    const deadline = await tradeDeadline(tx, s.id);
    if (deadline && now.getTime() >= deadline.getTime()) throw new LeagueError('The trade deadline has passed');
    const next = { ...tr, drops: [...tr.drops, ...drops.map((id) => ({ playerId: id, teamId: tr.receiverTeamId }))] };
    await validateTrade(tx, s.id, next, { ignoreTradeId: tr.id, checkReceiverDrops: true });
    await tx.update(trade).set({ status: 'accepted', acceptedAt: at, drops: next.drops }).where(eq(trade.id, tradeId));
    const [prop] = await tx.select().from(team).where(eq(team.id, tr.proposerTeamId));
    await logActivity(tx, s.leagueId, actor, 'trade_accepted', `${recv.name} accepted ${prop!.name}'s trade; it processes at ${tradeEarliestRun(at).toISOString()} at the earliest`, { tradeId });
  });
}

export async function cancelTrade(db: Db, actor: Actor, tradeId: number, now: Date = new Date()) {
  return inTx(db, async (tx) => {
    const [tr] = await tx.select().from(trade).where(eq(trade.id, tradeId));
    if (!tr) throw new LeagueError('No such trade');
    const { team: prop, season: s } = await teamWithSeason(tx, tr.proposerTeamId);
    requireTeamActor(actor, prop, s.leagueId);
    if (tr.status !== 'proposed') throw new LeagueError(`That trade is ${tr.status}`);
    await tx.update(trade).set({ status: 'cancelled', resolvedAt: now.toISOString() }).where(eq(trade.id, tradeId));
    await logActivity(tx, s.leagueId, actor, 'trade_cancelled', `${prop.name} withdrew a trade`, { tradeId });
  });
}

/** Veto (spec §10.1, §13): the commissioner, or the co-commissioner for trades involving the commissioner's team. */
export async function vetoTrade(db: Db, actor: Actor, tradeId: number, reason: string, now: Date = new Date()) {
  return inTx(db, async (tx) => {
    const [tr] = await tx.select().from(trade).where(eq(trade.id, tradeId));
    if (!tr) throw new LeagueError('No such trade');
    if (!['proposed', 'accepted'].includes(tr.status)) throw new LeagueError(`That trade is ${tr.status}`);
    const s = await getSeason(tx, tr.seasonId);
    const teams = await tx.select({ t: team, role: member.role }).from(team).leftJoin(member, eq(member.id, team.memberId)).where(inArray(team.id, [tr.proposerTeamId, tr.receiverTeamId]));
    const commishInvolved = teams.some((x) => x.role === 'commissioner');
    const allowed =
      actor.kind === 'system' ||
      (actor.leagueId === s.leagueId && (commishInvolved ? actor.role === 'co_commissioner' : actor.role === 'commissioner'));
    if (!allowed) throw new PermissionError(commishInvolved ? 'Only the co-commissioner can veto the commissioner’s trades' : 'Only the commissioner can veto trades');
    if (!reason.trim()) throw new LeagueError('Give a reason for the veto');
    await tx.update(trade).set({ status: 'vetoed', resolvedAt: now.toISOString(), reason: reason.trim() }).where(eq(trade.id, tradeId));
    await logActivity(tx, s.leagueId, actor, 'trade_vetoed', `Trade between ${teams.map((x) => x.t.name).join(' and ')} vetoed: ${reason.trim()}`, { tradeId });
  });
}

/** One processed step of the daily run, for the worker log and the health page. */
export interface DailyResult {
  drops: number;
  trades: { processed: number; failed: number; waiting: number };
  claims: { won: number; lost: number; failed: number };
}

/**
 * Steps 2–4 of the daily 03:00 run (spec §10.2), after gameweeks close: queued drops whose locks have released,
 * then trades, then waivers. `runTime` is the run's scheduled 03:00 ET.
 */
export async function runDailyTransactions(db: Db, seasonId: number, runTime: Date, now: Date = runTime): Promise<DailyResult> {
  const s = await getSeason(db, seasonId);
  const result: DailyResult = { drops: 0, trades: { processed: 0, failed: 0, waiting: 0 }, claims: { won: 0, lost: 0, failed: 0 } };
  const at = now.toISOString();
  const SYSTEM: Actor = { kind: 'system' };

  // 2. Queued drops
  await inTx(db, async (tx) => {
    const locked = await lockedPlayerIds(tx, seasonId, now);
    const queued = await tx.select({ r: roster, t: team }).from(roster).innerJoin(team, eq(team.id, roster.teamId)).where(and(eq(roster.seasonId, seasonId), isNull(roster.droppedAt), isNotNull(roster.dropQueuedAt)));
    for (const { r, t } of queued) {
      if (locked.has(r.playerId)) continue;
      await release(tx, r.id, at);
      result.drops++;
      await logActivity(tx, s.leagueId, SYSTEM, 'player_dropped', `${t.name}'s drop of ${await playerName(tx, r.playerId)} went through`, { teamId: t.id, playerId: r.playerId });
    }
  });

  // 3. Trades
  const accepted = await db.select().from(trade).where(and(eq(trade.seasonId, seasonId), eq(trade.status, 'accepted'))).orderBy(asc(trade.acceptedAt), asc(trade.id));
  for (const tr of accepted) {
    if (tradeEarliestRun(tr.acceptedAt!).getTime() > runTime.getTime()) {
      result.trades.waiting++;
      continue;
    }
    await inTx(db, async (tx) => {
      const locked = await lockedPlayerIds(tx, seasonId, now);
      if ([...tr.players.map((p) => p.playerId), ...tr.drops.map((d) => d.playerId)].some((id) => locked.has(id))) {
        result.trades.waiting++;
        return;
      }
      const names = new Map((await tx.select().from(team).where(inArray(team.id, [tr.proposerTeamId, tr.receiverTeamId]))).map((x) => [x.id, x.name]));
      const label = `${names.get(tr.proposerTeamId)} ↔ ${names.get(tr.receiverTeamId)}`;
      try {
        await validateTrade(tx, seasonId, tr, { ignoreTradeId: tr.id, checkReceiverDrops: true });
      } catch (e) {
        if (!(e instanceof LeagueError)) throw e;
        await tx.update(trade).set({ status: 'failed', resolvedAt: at, reason: e.message }).where(eq(trade.id, tr.id));
        await logActivity(tx, s.leagueId, SYSTEM, 'trade_failed', `Trade ${label} failed: ${e.message}`, { tradeId: tr.id });
        result.trades.failed++;
        return;
      }
      for (const d of tr.drops) {
        const [r] = await tx.select().from(roster).where(and(eq(roster.seasonId, seasonId), eq(roster.teamId, d.teamId), eq(roster.playerId, d.playerId), isNull(roster.droppedAt)));
        await release(tx, r!.id, at);
      }
      for (const p of tr.players) {
        const [r] = await tx.select().from(roster).where(and(eq(roster.seasonId, seasonId), eq(roster.teamId, p.fromTeamId), eq(roster.playerId, p.playerId), isNull(roster.droppedAt)));
        await release(tx, r!.id, at);
        const to = p.fromTeamId === tr.proposerTeamId ? tr.receiverTeamId : tr.proposerTeamId;
        await tx.insert(roster).values({ seasonId, teamId: to, playerId: p.playerId, acquiredAt: at, acquiredVia: 'trade' });
      }
      const net = tr.faabFromReceiver - tr.faabFromProposer;
      if (net !== 0) {
        const [a] = await tx.select().from(team).where(eq(team.id, tr.proposerTeamId));
        const [b] = await tx.select().from(team).where(eq(team.id, tr.receiverTeamId));
        await tx.update(team).set({ faab: a!.faab + net }).where(eq(team.id, a!.id));
        await tx.update(team).set({ faab: b!.faab - net }).where(eq(team.id, b!.id));
      }
      await tx.update(trade).set({ status: 'processed', resolvedAt: at }).where(eq(trade.id, tr.id));
      await logActivity(tx, s.leagueId, SYSTEM, 'trade_processed', `Trade ${label} went through`, { tradeId: tr.id });
      result.trades.processed++;
    });
  }

  // 4. Waivers
  await inTx(db, async (tx) => {
    const pending = await tx.select().from(waiverClaim).where(and(eq(waiverClaim.seasonId, seasonId), eq(waiverClaim.status, 'pending')));
    if (pending.length === 0) return;
    const avail = await playerAvailability(tx, seasonId, runTime);
    // Claims on players still on waivers past this run wait for a later run.
    const due = pending.filter((c) => {
      const a = avail.get(c.playerId);
      return !(a?.kind === 'waivers' && new Date(a.until).getTime() > runTime.getTime());
    });
    const standings = await seasonStandings(tx, seasonId);
    const priority = waiverPriority(s.waiverTiebreak ?? [], standings.map((r) => ({ ...r, games: r.wins + r.losses + r.ties })));
    const locked = await lockedPlayerIds(tx, seasonId, now);
    const fail = async (id: number, status: 'lost' | 'failed', reason: string) => {
      await tx.update(waiverClaim).set({ status, processedAt: at, reason }).where(eq(waiverClaim.id, id));
      result.claims[status]++;
    };
    for (const c of orderClaims(due, priority)) {
      const [owner] = await tx.select().from(roster).where(and(eq(roster.seasonId, seasonId), eq(roster.playerId, c.playerId), isNull(roster.droppedAt)));
      if (owner) {
        await fail(c.id, 'lost', 'Another team won him');
        continue;
      }
      const [tm] = await tx.select().from(team).where(eq(team.id, c.teamId));
      if (c.bid > tm!.faab) {
        await fail(c.id, 'failed', `Not enough FAAB (${tm!.faab}M left)`);
        continue;
      }
      const rows = await activeRoster(tx, seasonId, c.teamId);
      let dropRow: (typeof rows)[number] | null = null;
      if (c.dropPlayerId !== null) {
        dropRow = rows.find((r) => r.playerId === c.dropPlayerId) ?? null;
        if (!dropRow) {
          await fail(c.id, 'failed', 'The player to drop is no longer on your roster');
          continue;
        }
        if (dropRow.dropQueuedAt || locked.has(dropRow.playerId)) {
          await fail(c.id, 'failed', 'The player to drop is locked or already leaving');
          continue;
        }
        if (await inPendingTrade(tx, seasonId, dropRow.playerId)) {
          await fail(c.id, 'failed', 'The player to drop is in a pending trade');
          continue;
        }
      } else if (rows.length >= ROSTER_LIMIT) {
        await fail(c.id, 'failed', 'Roster full and no drop named');
        continue;
      }
      if (dropRow) await release(tx, dropRow.id, at);
      await tx.insert(roster).values({ seasonId, teamId: c.teamId, playerId: c.playerId, acquiredAt: at, acquiredVia: 'waiver', price: c.bid });
      await tx.update(team).set({ faab: tm!.faab - c.bid }).where(eq(team.id, c.teamId));
      await tx.update(waiverClaim).set({ status: 'won', processedAt: at }).where(eq(waiverClaim.id, c.id));
      result.claims.won++;
      await logActivity(
        tx,
        s.leagueId,
        SYSTEM,
        'waiver_won',
        `${tm!.name} claimed ${await playerName(tx, c.playerId)} for ${c.bid}M${dropRow ? `, dropped ${await playerName(tx, dropRow.playerId)}` : ''}`,
        { teamId: c.teamId, playerId: c.playerId, bid: c.bid },
      );
    }
  });
  return result;
}

/** Commissioner force add (spec §13): skips waivers and locks, keeps the 12-player limit. */
export async function forceAdd(db: Db, actor: Actor, teamId: number, playerId: number, dropPlayerId: number | null, reason: string, now: Date = new Date()) {
  const { team: t, season: s } = await teamWithSeason(db, teamId);
  if (!isCommissioner(actor, s.leagueId)) throw new PermissionError('Only the commissioner can do this');
  if (!reason.trim()) throw new LeagueError('Give a reason');
  return inTx(db, async (tx) => {
    const at = now.toISOString();
    const [owner] = await tx.select().from(roster).where(and(eq(roster.seasonId, s.id), eq(roster.playerId, playerId), isNull(roster.droppedAt)));
    if (owner) throw new LeagueError('He is on a roster: force-drop him first');
    if (dropPlayerId !== null) {
      const [r] = await tx.select().from(roster).where(and(eq(roster.seasonId, s.id), eq(roster.teamId, teamId), eq(roster.playerId, dropPlayerId), isNull(roster.droppedAt)));
      if (!r) throw new LeagueError('The drop is not on that roster');
      await release(tx, r.id, at);
    } else if ((await activeRoster(tx, s.id, teamId)).length >= ROSTER_LIMIT) {
      throw new LeagueError('That roster is full: name a drop');
    }
    await tx.insert(roster).values({ seasonId: s.id, teamId, playerId, acquiredAt: at, acquiredVia: 'commissioner' });
    await logActivity(tx, s.leagueId, actor, 'force_add', `Commissioner added ${await playerName(tx, playerId)} to ${t.name}: ${reason.trim()}`, { teamId, playerId, dropPlayerId });
  });
}

/** Commissioner force drop (spec §13): immediate, even if locked. */
export async function forceDrop(db: Db, actor: Actor, teamId: number, playerId: number, reason: string, now: Date = new Date()) {
  const { team: t, season: s } = await teamWithSeason(db, teamId);
  if (!isCommissioner(actor, s.leagueId)) throw new PermissionError('Only the commissioner can do this');
  if (!reason.trim()) throw new LeagueError('Give a reason');
  return inTx(db, async (tx) => {
    const [r] = await tx.select().from(roster).where(and(eq(roster.seasonId, s.id), eq(roster.teamId, teamId), eq(roster.playerId, playerId), isNull(roster.droppedAt)));
    if (!r) throw new LeagueError('He is not on that roster');
    await release(tx, r.id, now.toISOString());
    await logActivity(tx, s.leagueId, actor, 'force_drop', `Commissioner dropped ${await playerName(tx, playerId)} from ${t.name}: ${reason.trim()}`, { teamId, playerId });
  });
}

/** A team's transactions page: FAAB, roster flags, its claims and every trade it's in. */
export async function teamTransactions(db: Db, teamId: number) {
  const { team: t, season: s } = await teamWithSeason(db, teamId);
  const claims = await db
    .select({ c: waiverClaim, name: player.name })
    .from(waiverClaim)
    .innerJoin(player, eq(player.id, waiverClaim.playerId))
    .where(eq(waiverClaim.teamId, teamId))
    .orderBy(desc(waiverClaim.createdAt))
    .limit(50);
  const trades = await db
    .select()
    .from(trade)
    .where(and(eq(trade.seasonId, s.id), or(eq(trade.proposerTeamId, teamId), eq(trade.receiverTeamId, teamId))))
    .orderBy(desc(trade.proposedAt))
    .limit(50);
  return { team: t, season: s, claims, trades, deadline: await tradeDeadline(db, s.id) };
}

/** Every open trade in the season (commissioner veto list). */
export async function openTrades(db: Db, seasonId: number) {
  return db.select().from(trade).where(and(eq(trade.seasonId, seasonId), inArray(trade.status, ['proposed', 'accepted']))).orderBy(asc(trade.proposedAt));
}
