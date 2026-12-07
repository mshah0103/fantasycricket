import { describe, it, expect } from 'vitest';
import { eq } from 'drizzle-orm';
import { player, roster, season, seasonPlayer, team } from '@fc/db';
import {
  assignTeam, auctionCommand, auctionTick, getAuction, LeagueError, listActivity, pauseIfRunning,
  PermissionError, setupAuction, type MemberActor,
} from '../src/index';
import { setup } from './helpers';

const T0 = Date.parse('2027-03-01T00:00:00Z');
const at = (s: number) => new Date(T0 + s * 1000).toISOString();

async function draftLeague() {
  const ctx = await setup({ managers: 11 });
  const teams = await ctx.db.select().from(team).orderBy(team.id);
  const members = [ctx.commish, ...ctx.managers];
  for (const [i, t] of teams.entries()) await assignTeam(ctx.db, ctx.commish, t.id, members[i]!.memberId);
  const ps = await ctx.db.insert(player).values(Array.from({ length: 160 }, (_, i) => ({ name: `P${i}`, sportmonksId: String(1000 + i), position: 'BAT' as const }))).returning();
  await ctx.db.insert(seasonPlayer).values(ps.map((p) => ({ seasonId: ctx.seasonId, playerId: p.id })));
  const byTeam = new Map<number, MemberActor>();
  for (const [i, t] of teams.entries()) byTeam.set(t.id, members[i]!);
  return { ...ctx, teams, players: ps, byTeam };
}

describe('auction service', () => {
  it('needs every team assigned, randomizes the order from a seed and fixes the waiver tie-break', async () => {
    const ctx = await setup({ managers: 1 });
    await expect(setupAuction(ctx.db, ctx.commish, ctx.seasonId, { seed: 1 })).rejects.toThrow(/Assign every team/);
    await ctx.close();
    const d = await draftLeague();
    await expect(setupAuction(d.db, d.managers[0]!, d.seasonId)).rejects.toThrow(PermissionError);
    const st = await setupAuction(d.db, d.commish, d.seasonId, { seed: 42, nominationSeconds: 30 });
    expect([...st.order].sort((a, b) => a - b)).toEqual(d.teams.map((t) => t.id));
    expect(st.config.nominationSeconds).toBe(30);
    const [s] = await d.db.select().from(season);
    expect(s!.waiverTiebreak).toHaveLength(12);
    await d.close();
  });

  it('runs lots through nomination, bids and sale into rosters, and logs sales', async () => {
    const d = await draftLeague();
    const st = await setupAuction(d.db, d.commish, d.seasonId, { seed: 7 });
    const first = d.byTeam.get(st.order[0]!)!;
    const second = d.byTeam.get(st.order[1]!)!;
    await expect(auctionCommand(d.db, first, d.seasonId, { type: 'start' }, at(0))).rejects.toThrow(PermissionError);
    await auctionCommand(d.db, d.commish, d.seasonId, { type: 'start' }, at(0));
    await expect(auctionCommand(d.db, second, d.seasonId, { type: 'nominate', playerId: d.players[0]!.id, amount: 1 }, at(1))).rejects.toThrow(/your turn/);
    await auctionCommand(d.db, first, d.seasonId, { type: 'nominate', playerId: d.players[0]!.id, amount: 2 }, at(1));
    await auctionCommand(d.db, second, d.seasonId, { type: 'bid', amount: 5 }, at(3));
    expect(await auctionTick(d.db, d.seasonId, at(10))).toBeNull();
    const r = await auctionTick(d.db, d.seasonId, at(18));
    expect(r!.state.sales).toHaveLength(1);
    const rows = await d.db.select().from(roster);
    expect(rows).toEqual([expect.objectContaining({ teamId: st.order[1], playerId: d.players[0]!.id, price: 5, acquiredVia: 'draft' })]);
    expect((await listActivity(d.db, d.leagueId)).map((a) => a.kind)).toContain('draft_sale');
    await d.close();
  });

  it('two simultaneous equal bids: exactly one wins', async () => {
    const d = await draftLeague();
    const st = await setupAuction(d.db, d.commish, d.seasonId, { seed: 7 });
    await auctionCommand(d.db, d.commish, d.seasonId, { type: 'start' }, at(0));
    await auctionCommand(d.db, d.byTeam.get(st.order[0]!)!, d.seasonId, { type: 'nominate', playerId: d.players[0]!.id, amount: 1 }, at(1));
    const results = await Promise.allSettled([
      auctionCommand(d.db, d.byTeam.get(st.order[1]!)!, d.seasonId, { type: 'bid', amount: 2 }, at(2)),
      auctionCommand(d.db, d.byTeam.get(st.order[2]!)!, d.seasonId, { type: 'bid', amount: 2 }, at(2)),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((r) => r.status === 'rejected')!.reason).toBeInstanceOf(LeagueError);
    await d.close();
  });

  it('auto-nominates the best player from last season, and undo/edit keep rosters in step', async () => {
    const d = await draftLeague();
    const st = await setupAuction(d.db, d.commish, d.seasonId, { seed: 7 });
    await auctionCommand(d.db, d.commish, d.seasonId, { type: 'start' }, at(0));
    let r = await auctionTick(d.db, d.seasonId, at(61)); // nomination clock (60s) ran out
    expect(r!.state.lot).toMatchObject({ auto: true, highBid: 1, highTeamId: st.order[0] });
    r = await auctionTick(d.db, d.seasonId, at(80));
    expect(r!.state.sales).toHaveLength(1);
    const sold = r!.state.sales[0]!;
    await auctionCommand(d.db, d.commish, d.seasonId, { type: 'edit', lot: sold.lot, teamId: st.order[5], price: 9 }, at(81));
    expect((await d.db.select().from(roster))[0]).toMatchObject({ teamId: st.order[5], price: 9 });
    await auctionCommand(d.db, d.commish, d.seasonId, { type: 'undo' }, at(82));
    expect(await d.db.select().from(roster)).toHaveLength(0);
    await d.close();
  });

  it('pauses a running auction after a restart', async () => {
    const d = await draftLeague();
    await setupAuction(d.db, d.commish, d.seasonId, { seed: 7 });
    expect(await pauseIfRunning(d.db, d.seasonId, at(0))).toBeNull();
    await auctionCommand(d.db, d.commish, d.seasonId, { type: 'start' }, at(0));
    await pauseIfRunning(d.db, d.seasonId, at(10));
    expect((await getAuction(d.db, d.seasonId))!.state.status).toBe('paused');
    await d.close();
  });

  it('a full draft completes with 12 players a team and records the completion time', async () => {
    const d = await draftLeague();
    await setupAuction(d.db, d.commish, d.seasonId, { seed: 3 });
    await auctionCommand(d.db, d.commish, d.seasonId, { type: 'start' }, at(0));
    let t = 0;
    for (let i = 0; i < 144; i++) {
      t += 61;
      await auctionTick(d.db, d.seasonId, at(t)); // auto-nominate
      t += 16;
      await auctionTick(d.db, d.seasonId, at(t)); // sold at 1M to the nominator
    }
    const a = (await getAuction(d.db, d.seasonId))!;
    expect(a.state.status).toBe('complete');
    expect(await d.db.select().from(roster)).toHaveLength(144);
    expect((await d.db.select().from(season))[0]!.draftCompletedAt).not.toBeNull();
    await d.close();
  }, 60000);
});
