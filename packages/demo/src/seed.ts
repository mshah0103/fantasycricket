import { randomBytes } from 'node:crypto';
import { and, asc, eq, inArray, max, sql } from 'drizzle-orm';
import { account, activityLog, fixture, gameweek, player, roster, season, team, user, type Db } from '@fc/db';
import {
  actorForEmail, advanceGameweeks, applyFixturePoll, assignTeam, auctionCommand, auctionTick, bootstrapLeague, buildSeasonGameweeks,
  closeGameweek, ensureAllLineups, generateSchedule, getAuction, importFixtures, inviteMember, loadHistory, proposeTrade, publishSchedule,
  recordJob, refreshWinProbabilities, activeGameweeks, renameTeam, setupAuction, syncSquads, SYSTEM, type Actor, type FixtureInput,
  type HistoryRowInput, type MemberActor, type PlayerInput,
} from '@fc/league';
import { maxBid, mulberry32, roundRobin, type AuctionState } from '@fc/rules';
import { scorePlayerMatch } from '@fc/scoring';
import { DEMO_LEAGUE_NAME, FRANCHISES, MANAGERS, playerNames } from './names';
import { statsAfter, type Position } from './sim';
import { DEMO_PREFIX, fixtureMatch, pollAfter, seasonSquads } from './world';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Two matches a day. */
const FIXTURE_GAP = 12 * HOUR;
/** The live match is the second fixture of GW4 (fixtures are 0-based: GW1 = 0–4, … GW4 = 15–19). */
const LIVE_INDEX = 16;
/** Gameweeks played and closed before the live one. */
const CLOSED_GAMEWEEKS = 3;

/** Each franchise's squad: 18 players. 10 × 18 = 180 in the pool, 144 of them drafted. */
const SQUAD: { position: Position; label: string; count: number }[] = [
  { position: 'WK', label: 'Wicketkeeper', count: 2 },
  { position: 'BAT', label: 'Batsman', count: 6 },
  { position: 'ALL', label: 'Allrounder', count: 4 },
  { position: 'BWL', label: 'Bowler', count: 6 },
];

export interface DemoLogin {
  email: string;
  name: string;
  team: string;
  role: 'commissioner' | 'manager';
}

export interface SeedOptions {
  /** Argon2id hash of the shared demo password (the web app's format). */
  passwordHash: string;
  now?: Date;
  /** Seconds per delivery in the live match (the demo live process uses the same value). */
  ballSeconds?: number;
  /** How many deliveries of the live match have been bowled when the demo starts. */
  headStartDeliveries?: number;
  /** Monte Carlo runs for win probability (tests use fewer). */
  winProbRuns?: number;
  log?: (msg: string) => void;
}

export interface SeedResult {
  leagueId: number;
  seasonId: number;
  logins: DemoLogin[];
  liveFixture: string;
}

const pad = (n: number, w = 3) => String(n).padStart(w, '0');
const franchiseId = (i: number) => `${DEMO_PREFIX}t-${pad(i + 1, 2)}`;

/** 14 rounds of five matches: a single round robin of the ten franchises, then the first five rounds again, reversed. */
function franchiseRounds(): [number, number][][] {
  const single = roundRobin(FRANCHISES.map((_, i) => String(i)), 7).map((r) => r.map(([a, b]) => [Number(a), Number(b)] as [number, number]));
  return [...single, ...single.slice(0, 5).map((r) => r.map(([a, b]) => [b, a] as [number, number]))];
}

/** Puts activity rows written since `afterId` at a simulated time, so the activity feed reads like a season. */
async function backdate(db: Db, afterId: number, at: Date) {
  await db.update(activityLog).set({ at: at.toISOString() }).where(sql`${activityLog.id} > ${afterId}`);
}

async function lastActivityId(db: Db) {
  const [r] = await db.select({ id: max(activityLog.id) }).from(activityLog);
  return r?.id ?? 0;
}

/**
 * Builds the whole demo league in an empty database: invented franchises and players with a season of history,
 * twelve managers with passwords, a finished auction draft, three closed gameweeks, and a fourth that is live with
 * one match in progress. Every date is relative to `now`.
 */
export async function seedDemo(db: Db, opts: SeedOptions): Promise<SeedResult> {
  const now = opts.now ?? new Date();
  const log = opts.log ?? (() => {});
  const ballMs = (opts.ballSeconds ?? 4) * 1000;
  const headStart = opts.headStartDeliveries ?? 40;
  const year = now.getUTCFullYear();
  const rand = mulberry32(year);

  // --- League, managers and passwords ------------------------------------------------------------------------------
  const liveStart = new Date(now.getTime() - headStart * ballMs);
  const fixtureTime = (i: number) => new Date(liveStart.getTime() + (i - LIVE_INDEX) * FIXTURE_GAP);
  const draftAt = new Date(fixtureTime(0).getTime() - 2 * DAY);
  const setupAt = new Date(draftAt.getTime() - 5 * DAY);

  const { leagueId, seasonId } = await bootstrapLeague(db, { name: DEMO_LEAGUE_NAME, year, commissionerEmail: MANAGERS[0]!.email, teamCount: MANAGERS.length });
  const commish = (await actorForEmail(db, MANAGERS[0]!.email))!;
  for (const m of MANAGERS.slice(1)) await inviteMember(db, commish, leagueId, m.email);
  for (const m of MANAGERS) {
    const id = randomBytes(18).toString('base64url');
    await db.insert(user).values({ id, name: m.name, email: m.email, emailVerified: true });
    await db.insert(account).values({ id: randomBytes(18).toString('base64url'), accountId: id, providerId: 'credential', userId: id, password: opts.passwordHash });
  }
  const teams = await db.select().from(team).where(eq(team.seasonId, seasonId)).orderBy(asc(team.id));
  const actors = new Map<number, MemberActor>(); // team id → its manager
  for (const [i, m] of MANAGERS.entries()) {
    const a = (await actorForEmail(db, m.email))!;
    await assignTeam(db, commish, teams[i]!.id, a.memberId);
    await renameTeam(db, a, teams[i]!.id, m.team);
    actors.set(teams[i]!.id, a);
  }
  await backdate(db, 0, setupAt);
  log(`league "${DEMO_LEAGUE_NAME}" with ${MANAGERS.length} managers`);

  // --- Player directory, last season's history, this season's squads ---------------------------------------------
  const names = playerNames(FRANCHISES.length * 18, rand);
  const franchiseInputs = FRANCHISES.map((f, i) => ({ smTeamId: franchiseId(i), name: f.name, code: f.code, imageUrl: null }));
  const squads: { teamSmId: string; players: PlayerInput[] }[] = FRANCHISES.map((_, i) => ({ teamSmId: franchiseId(i), players: [] }));
  let n = 0;
  for (const sq of squads) {
    for (const slot of SQUAD) {
      for (let k = 0; k < slot.count; k++) {
        sq.players.push({ sportmonksId: `${DEMO_PREFIX}p-${pad(n + 1)}`, name: names[n]!, positionName: slot.label, imageUrl: null });
        n++;
      }
    }
  }
  const allPlayers = squads.flatMap((s) => s.players);
  const simSquads = new Map(
    squads.map((s) => [s.teamSmId, s.players.map((p) => ({ smId: p.sportmonksId, position: SQUAD.find((x) => x.label === p.positionName)!.position }))]),
  );

  const rounds = franchiseRounds();
  const history: HistoryRowInput[] = [];
  const lastSeasonStart = new Date(Date.UTC(year - 1, 2, 22, 14));
  rounds.flat().forEach(([a, b], i) => {
    const f = { sportmonksId: `${DEMO_PREFIX}f-${year - 1}-${pad(i + 1)}`, localTeamSmId: franchiseId(a), visitorTeamSmId: franchiseId(b) };
    const m = fixtureMatch(f, simSquads);
    const startingAt = new Date(lastSeasonStart.getTime() + i * FIXTURE_GAP).toISOString();
    for (const stats of statsAfter(m, m.deliveries.length)) {
      const score = scorePlayerMatch(stats);
      history.push({
        playerKey: stats.playerId,
        fixtureSmId: f.sportmonksId,
        year: year - 1,
        startingAt,
        round: `Match ${i + 1}`,
        matchNumber: i + 1,
        teamSmId: stats.teamId,
        opponentSmId: stats.teamId === f.localTeamSmId ? f.visitorTeamSmId : f.localTeamSmId,
        totalHalfPoints: score.totalHalfPoints,
        rulesVersion: score.rulesVersion,
        stats: stats as unknown as Record<string, unknown>,
        components: score.components,
        flags: score.flags,
      });
    }
  });
  let mark = await lastActivityId(db);
  await loadHistory(db, SYSTEM, leagueId, { franchises: franchiseInputs, players: allPlayers, cricsheetPlayers: [], rows: history });
  await syncSquads(db, SYSTEM, seasonId, squads.map((s, i) => ({ ...s, franchise: franchiseInputs[i]! })), setupAt);
  await backdate(db, mark, setupAt);
  log(`${allPlayers.length} invented players across ${FRANCHISES.length} franchises, ${history.length} player-matches of ${year - 1} history`);

  // --- Fixtures, gameweeks, schedule -----------------------------------------------------------------------------
  const fixtures: FixtureInput[] = rounds.flat().map(([a, b], i) => ({
    sportmonksId: `${DEMO_PREFIX}f-${year}-${pad(i + 1)}`,
    matchNumber: i + 1,
    round: `Match ${i + 1}`,
    startingAt: fixtureTime(i).toISOString(),
    localTeamSmId: franchiseId(a),
    visitorTeamSmId: franchiseId(b),
    status: 'NS',
  }));
  mark = await lastActivityId(db);
  await importFixtures(db, SYSTEM, seasonId, fixtures);
  await buildSeasonGameweeks(db, SYSTEM, seasonId);
  await generateSchedule(db, commish, seasonId, 2027);
  await publishSchedule(db, commish, seasonId);
  await backdate(db, mark, setupAt);
  log(`${fixtures.length} fixtures in ${rounds.length} gameweeks; schedule published`);

  // --- The auction draft ------------------------------------------------------------------------------------------
  mark = await lastActivityId(db);
  await setupAuction(db, commish, seasonId, { seed: 2027, draftAt: draftAt.toISOString(), nominationSeconds: 60, bidSeconds: 15 });
  await backdate(db, mark, setupAt);
  await runAuction(db, seasonId, commish, actors, draftAt, rand);
  log('auction draft complete');

  // --- Gameweeks 1–3 played and closed, GW4 live -------------------------------------------------------------------
  const gws = await db.select().from(gameweek).where(eq(gameweek.seasonId, seasonId)).orderBy(asc(gameweek.number));
  const squadsNow = await seasonSquads(db, seasonId);
  for (const g of gws.slice(0, CLOSED_GAMEWEEKS + 1)) {
    const fxs = await db.select().from(fixture).where(eq(fixture.gameweekId, g.id)).orderBy(asc(fixture.startingAt));
    const before = new Date(new Date(g.windowStart).getTime() - HOUR);
    mark = await lastActivityId(db);
    await ensureAllLineups(db, seasonId, before);
    await backdate(db, mark, before);
    for (const f of fxs) {
      const start = new Date(f.startingAt);
      if (start.getTime() >= liveStart.getTime() && f.sportmonksId !== fixtures[LIVE_INDEX]!.sportmonksId) continue;
      const m = fixtureMatch(f, squadsNow);
      mark = await lastActivityId(db);
      if (f.sportmonksId === fixtures[LIVE_INDEX]!.sportmonksId) {
        await applyFixturePoll(db, seasonId, pollAfter(m, headStart, f.startingAt), now);
        await backdate(db, mark, start);
      } else {
        const end = new Date(start.getTime() + 3.5 * HOUR);
        await applyFixturePoll(db, seasonId, pollAfter(m, m.deliveries.length, f.startingAt), end);
        await backdate(db, mark, start);
      }
    }
    if (g.number <= CLOSED_GAMEWEEKS) {
      const closeAt = new Date(new Date(fxs.at(-1)!.startingAt).getTime() + 9 * HOUR);
      await advanceGameweeks(db, seasonId, closeAt);
      mark = await lastActivityId(db);
      await closeGameweek(db, SYSTEM, g.id, closeAt);
      await backdate(db, mark, closeAt);
      log(`GW${g.number} played and closed`);
    }
  }
  await ensureAllLineups(db, seasonId, now);
  for (const g of await activeGameweeks(db, seasonId)) await refreshWinProbabilities(db, g.id, now, opts.winProbRuns);

  // A trade offer waiting for the commissioner's team, so there's something to act on.
  await offerTrade(db, seasonId, teams[1]!.id, teams[0]!.id, actors.get(teams[1]!.id)!, now).catch((e) => log(`(no demo trade: ${(e as Error).message})`));

  await recordJob(db, 'daily', true, { demo: true }, undefined, now);
  await recordJob(db, 'cycle', true, { demo: true }, undefined, now);
  log(`GW${CLOSED_GAMEWEEKS + 1} is live: ${fixtures[LIVE_INDEX]!.round} in progress`);

  return {
    leagueId,
    seasonId,
    liveFixture: fixtures[LIVE_INDEX]!.sportmonksId,
    logins: MANAGERS.map((m, i) => ({ email: m.email, name: m.name, team: m.team, role: i === 0 ? 'commissioner' : 'manager' })),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// The auction: every team bids by a simple valuation (last season's points, adjusted for positional need).
// ---------------------------------------------------------------------------------------------------------------

const MIN_NEED: Record<Position, number> = { WK: 1, BAT: 2, ALL: 1, BWL: 2 };
const IDEAL: Record<Position, number> = { WK: 2, BAT: 4, ALL: 3, BWL: 3 };

async function runAuction(db: Db, seasonId: number, commish: Actor, actors: Map<number, MemberActor>, draftAt: Date, rand: () => number) {
  const s = (await db.select().from(season).where(eq(season.id, seasonId)))[0]!;
  const pool = await db
    .select({ id: player.id, position: player.position, pts: sql<number>`coalesce((select sum(total_half_points) from player_match pm where pm.player_id = ${player.id} and pm.year = ${s.year - 1}), 0)::int` })
    .from(player)
    .where(sql`${player.id} in (select player_id from season_player where season_id = ${seasonId})`);
  const byId = new Map(pool.map((p) => [p.id, p]));
  // Price: points squared, scaled so the 144 players who will be drafted cost about 92% of all budgets.
  const sorted = [...pool].sort((a, b) => b.pts - a.pts);
  const top = sorted.slice(0, 144);
  const base = (p: { pts: number }) => Math.max(0, p.pts) ** 2;
  const scale = (12 * 200 * 0.92) / top.reduce((n, p) => n + base(p), 0);
  const price = (id: number) => Math.max(1, base(byId.get(id)!) * scale);

  let t = draftAt.getTime();
  const at = () => new Date(t).toISOString();
  let mark = await lastActivityId(db);
  await auctionCommand(db, commish, seasonId, { type: 'start' }, at());

  const counts = (st: AuctionState, teamId: number) => {
    const c: Record<Position, number> = { WK: 0, BAT: 0, ALL: 0, BWL: 0 };
    for (const x of st.sales) if (x.teamId === teamId) c[(byId.get(x.playerId)?.position ?? 'BAT') as Position]++;
    return c;
  };
  /** How much a team wants another player of this position. */
  const need = (st: AuctionState, teamId: number, pos: Position) => {
    const c = counts(st, teamId);
    const open = st.config.rosterSize - Object.values(c).reduce((a, b) => a + b, 0);
    const unmet = (Object.keys(MIN_NEED) as Position[]).reduce((n, p) => n + Math.max(0, MIN_NEED[p] - c[p]), 0);
    if (c[pos] < MIN_NEED[pos]) return 1.5;
    if (open <= unmet) return 0; // every remaining spot is spoken for
    return c[pos] < IDEAL[pos] ? 1 : 0.45;
  };

  for (let guard = 0; guard < 2000; guard++) {
    const a = (await getAuction(db, seasonId))!;
    const st = a.state;
    if (st.status === 'complete') break;
    if (st.status === 'nominating') {
      const teamId = st.order[st.nominator]!;
      const sold = new Set(st.sales.map((x) => x.playerId));
      const options = sorted.filter((p) => !sold.has(p.id) && need(st, teamId, (p.position ?? 'BAT') as Position) >= 1);
      const pick = options[Math.floor(rand() * Math.min(3, options.length))] ?? sorted.find((p) => !sold.has(p.id))!;
      t += (10 + rand() * 30) * 1000;
      await auctionCommand(db, actors.get(teamId)!, seasonId, { type: 'nominate', playerId: pick.id, amount: 1 }, at());
      continue;
    }
    if (st.status === 'bidding' && st.lot) {
      const lot = st.lot;
      const pos = (byId.get(lot.playerId)?.position ?? 'BAT') as Position;
      const value = price(lot.playerId);
      const vals = st.order
        .map((teamId) => ({ teamId, v: Math.min(maxBid(st, teamId), Math.floor(value * need(st, teamId, pos) * (0.75 + rand() * 0.5))) }))
        .filter((x) => x.v >= 1)
        .sort((x, y) => y.v - x.v);
      const [first, second] = vals;
      let high = { teamId: lot.highTeamId, amount: lot.highBid };
      const tryBid = async (teamId: number, amount: number) => {
        if (teamId === high.teamId || amount <= high.amount) return;
        t += (2 + rand() * 6) * 1000;
        try {
          await auctionCommand(db, actors.get(teamId)!, seasonId, { type: 'bid', amount }, at());
          high = { teamId, amount };
        } catch {
          // Over its maximum: it drops out.
        }
      };
      if (second) await tryBid(second.teamId, second.v);
      if (first) await tryBid(first.teamId, Math.min(first.v, high.amount + 1));
      t += st.config.bidSeconds * 1000 + 1000;
      await auctionTick(db, seasonId, at());
      continue;
    }
    throw new Error(`Unexpected auction state ${st.status}`);
  }
  await db.update(activityLog).set({ at: sql`${draftAt.toISOString()}::timestamptz + (${activityLog.id} - ${mark}) * interval '25 seconds'` }).where(sql`${activityLog.id} > ${mark}`);
}

/** Team `from` offers its third-best player for `to`'s fourth-best, a fair-looking swap to accept or turn down. */
async function offerTrade(db: Db, seasonId: number, from: number, to: number, actor: MemberActor, now: Date) {
  const ranked = async (teamId: number) =>
    (
      await db
        .select({ id: roster.playerId, pts: sql<number>`coalesce((select sum(total_half_points) from player_match pm where pm.player_id = ${roster.playerId}), 0)::int` })
        .from(roster)
        .where(and(eq(roster.teamId, teamId), sql`${roster.droppedAt} is null`))
    ).sort((a, b) => b.pts - a.pts);
  const give = (await ranked(from))[2]!.id;
  const get = (await ranked(to))[3]!.id;
  const ids = [give, get];
  if ((await db.select().from(player).where(inArray(player.id, ids))).length !== 2) return;
  await proposeTrade(db, actor, { proposerTeamId: from, receiverTeamId: to, give: [give], get: [get], faabGive: 5, faabGet: 0, drops: [] }, now);
}
