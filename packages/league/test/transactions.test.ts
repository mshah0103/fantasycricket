import { describe, it, expect } from 'vitest';
import { and, eq, isNull } from 'drizzle-orm';
import { player, playerMatch, roster, season, seasonPlayer, team, trade, waiverClaim } from '@fc/db';
import {
  addFreeAgent, applyFixturePoll, cancelQueuedDrop, closeGameweek, correctStat, dropPlayer, forceAdd, forceDrop,
  getLineup, LeagueError, listActivity, PermissionError, playerAvailability, proposeTrade, respondToTrade, runDailyTransactions,
  setCoCommissioner, submitClaim, SYSTEM, vetoTrade, matchupDetail,
} from '../src/index';
import { after, before, liveLeague, poll } from './liveHelpers';

const DRAFT_DONE = '2027-03-01T01:00:00Z'; // waivers clear at the 03:00 ET run on 2027-03-02 (08:00Z)
const PRE_SEASON = new Date('2027-03-05T12:00:00Z');
const RUN = (iso: string) => new Date(iso);

async function league() {
  const d = await liveLeague();
  await d.db.update(season).set({ draftCompletedAt: DRAFT_DONE, waiverTiebreak: [] }).where(eq(season.id, d.seasonId));
  const teams = await d.db.select().from(team).orderBy(team.id);
  await d.db.update(season).set({ waiverTiebreak: teams.map((t) => t.id) }).where(eq(season.id, d.seasonId));
  // four unrostered pool players (franchise 1), in the pool since January
  const extra = await d.db.insert(player).values([0, 1, 2, 3].map((i) => ({ name: `FA${i}`, sportmonksId: String(7000 + i), position: 'BAT' as const }))).returning();
  await d.db.insert(seasonPlayer).values(extra.map((p) => ({ seasonId: d.seasonId, playerId: p.id, franchiseSmId: '1', firstSeenAt: '2027-01-01T00:00:00Z' })));
  const rosterOf = async (teamId: number) =>
    (await d.db.select().from(roster).where(and(eq(roster.teamId, teamId), isNull(roster.droppedAt)))).map((r) => r.playerId).sort((a, b) => a - b);
  const C = teams[2]!.id;
  return { ...d, extra, rosterOf, C };
}

describe('free agency and drops', () => {
  it('adds a free agent with a drop; the dropped player goes on waivers', async () => {
    const d = await league();
    const [fa] = d.extra;
    const a0 = (await d.rosterOf(d.A))[0]!;
    await expect(addFreeAgent(d.db, d.m1, d.A, fa!.id, a0, PRE_SEASON)).rejects.toThrow(PermissionError);
    await expect(addFreeAgent(d.db, d.commish, d.A, fa!.id, null, PRE_SEASON)).rejects.toThrow(/full/);
    await addFreeAgent(d.db, d.commish, d.A, fa!.id, a0, PRE_SEASON);
    expect(await d.rosterOf(d.A)).toContain(fa!.id);
    const av = (await playerAvailability(d.db, d.seasonId, PRE_SEASON)).get(a0)!;
    expect(av).toEqual({ kind: 'waivers', until: '2027-03-06T08:00:00.000Z' }); // 12 h later is the 6th 00:00Z → the 03:00 EST run
    await expect(addFreeAgent(d.db, d.commish, d.C, a0, null, PRE_SEASON)).rejects.toThrow(/waivers/);
    expect((await playerAvailability(d.db, d.seasonId, RUN('2027-03-06T08:00:00Z'))).get(a0)!.kind).toBe('free_agent');
    // a team below 12 can add without a drop
    await addFreeAgent(d.db, d.commish, d.C, d.extra[1]!.id, null, PRE_SEASON);
    await d.close();
  });

  it('queues the drop of a locked player until his gameweek closes', async () => {
    const d = await league();
    const l = await getLineup(d.db, d.A, d.gw1.id, after(0));
    const lockedP = l.entries.find((e) => e.locked)!.playerId;
    const r = await dropPlayer(d.db, d.commish, d.A, lockedP, after(0));
    expect(r.queued).toBe(true);
    await cancelQueuedDrop(d.db, d.commish, d.A, lockedP);
    await dropPlayer(d.db, d.commish, d.A, lockedP, after(0));
    await expect(dropPlayer(d.db, d.commish, d.A, lockedP, after(0))).rejects.toThrow(/already queued/);
    await applyFixturePoll(d.db, d.seasonId, poll(0, '1st Innings', []), after(0));
    let res = await runDailyTransactions(d.db, d.seasonId, RUN('2027-03-21T07:00:00Z'));
    expect(res.drops).toBe(0);
    expect(await d.rosterOf(d.A)).toContain(lockedP);
    await closeGameweek(d.db, SYSTEM, d.gw1.id, after(4, 600));
    res = await runDailyTransactions(d.db, d.seasonId, RUN('2027-03-25T08:00:00Z')); // before GW2's first fixture locks him again
    expect(res.drops).toBe(1);
    expect(await d.rosterOf(d.A)).not.toContain(lockedP);
    await d.close();
  });
});

describe('waivers', () => {
  it('processes blind claims by bid, then priority; charges FAAB; losers lose', async () => {
    const d = await league();
    // a fresh signing: on waivers until the first run 12 h after he appears
    const [fresh] = await d.db.insert(player).values({ name: 'Fresh', sportmonksId: '7100', position: 'ALL' }).returning();
    await d.db.insert(seasonPlayer).values({ seasonId: d.seasonId, playerId: fresh!.id, franchiseSmId: '1', firstSeenAt: '2027-03-05T22:00:00Z' });
    const aDrop = (await d.rosterOf(d.A))[0]!;
    const bDrop = (await d.rosterOf(d.B))[0]!;
    await expect(submitClaim(d.db, d.commish, d.A, d.extra[0]!.id, 5, aDrop, PRE_SEASON)).rejects.toThrow(/free agent/);
    await expect(submitClaim(d.db, d.commish, d.A, fresh!.id, 101, aDrop, PRE_SEASON)).rejects.toThrow(/100M/);
    const LATE = RUN('2027-03-05T23:00:00Z');
    await submitClaim(d.db, d.commish, d.A, fresh!.id, 7, aDrop, LATE);
    await submitClaim(d.db, d.m1, d.B, fresh!.id, 9, bDrop, LATE);
    await submitClaim(d.db, d.commish, d.C, fresh!.id, 9, null, LATE);
    // too early: the 03:00 run on the 6th is less than 12 h after he appeared
    let res = await runDailyTransactions(d.db, d.seasonId, RUN('2027-03-06T08:00:00Z'));
    expect(res.claims).toEqual({ won: 0, lost: 0, failed: 0 });
    res = await runDailyTransactions(d.db, d.seasonId, RUN('2027-03-07T08:00:00Z'));
    // B and C both bid 9; before results, the draft tiebreak (team id order here) puts B first
    expect(res.claims).toEqual({ won: 1, lost: 2, failed: 0 });
    expect(await d.rosterOf(d.B)).toContain(fresh!.id);
    expect(await d.rosterOf(d.B)).not.toContain(bDrop);
    const [b] = await d.db.select().from(team).where(eq(team.id, d.B));
    expect(b!.faab).toBe(91);
    const claims = await d.db.select().from(waiverClaim).orderBy(waiverClaim.id);
    expect(claims.map((c) => c.status)).toEqual(['lost', 'won', 'lost']);
    expect((await listActivity(d.db, d.leagueId)).map((a) => a.kind)).toContain('waiver_won');
    await d.close();
  });
});

describe('trades', () => {
  it('proposes, accepts, waits 12 hours and a daily run, then swaps players and FAAB', async () => {
    const d = await league();
    const aP = (await d.rosterOf(d.A))[0]!;
    const bP = (await d.rosterOf(d.B))[0]!;
    await expect(proposeTrade(d.db, d.m1, { proposerTeamId: d.A, receiverTeamId: d.B, give: [aP], get: [bP], faabGive: 0, faabGet: 5, drops: [] })).rejects.toThrow(PermissionError);
    const id = await proposeTrade(d.db, d.commish, { proposerTeamId: d.A, receiverTeamId: d.B, give: [aP], get: [bP], faabGive: 0, faabGet: 5, drops: [] }, PRE_SEASON);
    await expect(dropPlayer(d.db, d.commish, d.A, aP, PRE_SEASON)).rejects.toThrow(/pending trade/);
    await respondToTrade(d.db, d.m1, id, true, [], RUN('2027-03-05T22:00:00Z')); // +12 h = 10:00Z on the 6th
    let res = await runDailyTransactions(d.db, d.seasonId, RUN('2027-03-06T08:00:00Z'));
    expect(res.trades).toEqual({ processed: 0, failed: 0, waiting: 1 });
    res = await runDailyTransactions(d.db, d.seasonId, RUN('2027-03-07T08:00:00Z'));
    expect(res.trades.processed).toBe(1);
    expect(await d.rosterOf(d.A)).toContain(bP);
    expect(await d.rosterOf(d.B)).toContain(aP);
    const teams = new Map((await d.db.select().from(team)).map((t) => [t.id, t.faab]));
    expect([teams.get(d.A), teams.get(d.B)]).toEqual([105, 95]);
    await d.close();
  });

  it('needs drops past 12, waits on locks, and lets only the co-commissioner veto the commissioner’s trade', async () => {
    const d = await league();
    const aP = (await d.rosterOf(d.A))[0]!;
    const bPs = (await d.rosterOf(d.B)).slice(0, 2);
    await expect(proposeTrade(d.db, d.commish, { proposerTeamId: d.A, receiverTeamId: d.B, give: [aP], get: bPs, faabGive: 0, faabGet: 0, drops: [] }, PRE_SEASON)).rejects.toThrow(/more than 12/);
    const aDrop = (await d.rosterOf(d.A))[1]!;
    const id = await proposeTrade(d.db, d.commish, { proposerTeamId: d.A, receiverTeamId: d.B, give: [aP], get: bPs, faabGive: 0, faabGet: 0, drops: [aDrop] }, PRE_SEASON);
    await expect(vetoTrade(d.db, d.commish, id, 'collusion')).rejects.toThrow(/co-commissioner/);
    await setCoCommissioner(d.db, d.commish, d.leagueId, d.m1.memberId);
    const m1 = { ...d.m1, role: 'co_commissioner' as const };
    await expect(vetoTrade(d.db, m1, id, ' ')).rejects.toThrow(LeagueError);
    await vetoTrade(d.db, m1, id, 'testing the veto');
    expect((await d.db.select().from(trade))[0]!.status).toBe('vetoed');
    await expect(respondToTrade(d.db, m1, id, true)).rejects.toThrow(/vetoed/);

    // a trade with a locked player waits for his gameweek to close
    const l = await getLineup(d.db, d.A, d.gw1.id, after(0));
    const lockedP = l.entries.find((e) => e.locked)!.playerId;
    const bOne = (await d.rosterOf(d.B))[0]!;
    const id2 = await proposeTrade(d.db, d.commish, { proposerTeamId: d.A, receiverTeamId: d.B, give: [lockedP], get: [bOne], faabGive: 0, faabGet: 0, drops: [] }, after(0));
    await respondToTrade(d.db, m1, id2, true, [], after(0));
    await applyFixturePoll(d.db, d.seasonId, poll(0, '1st Innings', []), after(0));
    const res = await runDailyTransactions(d.db, d.seasonId, RUN('2027-03-23T07:00:00Z'), after(2));
    expect(res.trades.waiting).toBe(1);
    await d.close();
  });
});

describe('commissioner tools', () => {
  it('corrects a stat, keeps it across polls, and re-settles a final gameweek', async () => {
    const d = await league();
    const l = await getLineup(d.db, d.A, d.gw1.id, before(0));
    const starter = l.entries.find((e) => e.slot !== 'BENCH' && e.franchiseSmId === '1')!;
    const idx = d.players.findIndex((p) => p.id === starter.playerId);
    const stats = { fixtureId: '80001', playerId: String(5000 + idx), teamId: '1', regulation: { batting: null, bowling: null, fielding: { catches: 0, stumpings: 0, runOuts: 0 } }, superOver: null, flags: [] };
    const p = poll(0, 'Finished', [[idx, 0]]);
    p.players![0]!.stats = stats;
    await applyFixturePoll(d.db, d.seasonId, p, after(0));
    await expect(correctStat(d.db, d.m1, d.seasonId, starter.playerId, '80001', 'fielding.runOuts', 1, 'missed run-out')).rejects.toThrow(PermissionError);
    await correctStat(d.db, d.commish, d.seasonId, starter.playerId, '80001', 'fielding.runOuts', 1, 'missed run-out', after(0, 300));
    const total = async () => (await d.db.select().from(playerMatch).where(eq(playerMatch.playerId, starter.playerId)))[0]!.totalHalfPoints;
    const corrected = await total();
    expect(corrected).toBeGreaterThan(0);
    await applyFixturePoll(d.db, d.seasonId, p, after(0, 310));
    expect(await total()).toBe(corrected);
    // settle, then a correction on the final gameweek re-settles it
    await closeGameweek(d.db, SYSTEM, d.gw1.id, after(4, 600));
    await correctStat(d.db, d.commish, d.seasonId, starter.playerId, '80001', 'fielding.catches', 2, 'two catches missed', after(5));
    const detail = await matchupDetail(d.db, d.matchupA.id);
    const mine = detail!.matchup.homeTeamId === d.A ? detail!.matchup.homePoints : detail!.matchup.awayPoints;
    expect(mine).toBe(await total());
    expect(detail!.matchup.settledAt).not.toBeNull();
    const kinds = (await listActivity(d.db, d.leagueId)).map((a) => a.kind);
    expect(kinds).toEqual(expect.arrayContaining(['stat_correction', 'gameweek_reopened']));
    await d.close();
  });

  it('force adds and drops with a reason', async () => {
    const d = await league();
    const aP = (await d.rosterOf(d.A))[0]!;
    await expect(forceDrop(d.db, d.m1, d.A, aP, 'x')).rejects.toThrow(PermissionError);
    await forceDrop(d.db, d.commish, d.A, aP, 'dispute');
    await forceAdd(d.db, d.commish, d.A, d.extra[2]!.id, null, 'dispute');
    expect(await d.rosterOf(d.A)).toContain(d.extra[2]!.id);
    await expect(forceAdd(d.db, d.commish, d.A, d.extra[3]!.id, null, 'dispute')).rejects.toThrow(/full/);
    await d.close();
  });
});
