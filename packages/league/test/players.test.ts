import { describe, it, expect } from 'vitest';
import { eq } from 'drizzle-orm';
import { player, playerMatch, seasonPlayer } from '@fc/db';
import {
  addPlayerManually, getPlayerPage, linkPlayer, listSeasonPool, loadHistory, PermissionError, projectSeasonPool,
  rankByPosition, seasonRankings, setPlayerActive, setPlayerPosition, syncSquads, SYSTEM, type HistoryRowInput,
} from '../src/index';
import { setup } from './helpers';

const stats = (runs: number, wickets = 0) => ({
  regulation: {
    batting: { runs, ballsFaced: runs, fours: 0, sixes: 0, dismissal: null },
    bowling: wickets ? { legalBalls: 24, runsConceded: 30, wickets, dots: 10, maidens: 0, wideDeliveries: 0, noBallDeliveries: 0 } : null,
    fielding: { catches: 1, stumpings: 0, runOuts: 0 },
  },
  superOver: null,
});

function row(playerKey: string, fixture: number, year: number, team: string, total: number): HistoryRowInput {
  return {
    playerKey, fixtureSmId: String(fixture), year, startingAt: new Date(Date.UTC(year, 3, fixture % 28 + 1)).toISOString(),
    round: `${fixture}th Match`, matchNumber: fixture, teamSmId: team, opponentSmId: team === '6' ? '5' : '6',
    totalHalfPoints: total, rulesVersion: 't20-v0.7', stats: stats(total / 2), components: [], flags: [],
  };
}

async function seeded() {
  const ctx = await setup({ managers: 1 });
  const rows: HistoryRowInput[] = [];
  for (let f = 1; f <= 6; f++) {
    rows.push(row('284', f, 2026, '6', 100 + f)); // Bumrah, every MI match
    if (f % 2) rows.push(row('31', f, 2026, '5', 60)); // Marsh, every other KKR... (team 5)
    rows.push(row('cs:abc', f, 2010, '6', 40));
  }
  await loadHistory(ctx.db, SYSTEM, ctx.leagueId, {
    franchises: [{ smTeamId: '6', name: 'Mumbai Indians', code: 'MI', imageUrl: null }, { smTeamId: '5', name: 'Kolkata Knight Riders', code: 'KKR', imageUrl: null }],
    players: [
      { sportmonksId: '284', name: 'Jasprit Bumrah', positionName: 'Bowler', imageUrl: 'b.png' },
      { sportmonksId: '31', name: 'Mitchell Marsh', positionName: 'Allrounder', imageUrl: null },
    ],
    cricsheetPlayers: [{ cricsheetId: 'cs:abc', name: 'Old Timer' }],
    rows,
  });
  return ctx;
}

describe('rankByPosition', () => {
  it('uses competition ranking within positions, and ppm ranks only with 4+ matches', () => {
    const r = rankByPosition([
      { playerId: 1, position: 'BAT', matches: 10, total: 500 },
      { playerId: 2, position: 'BAT', matches: 3, total: 400 },
      { playerId: 3, position: 'BAT', matches: 8, total: 400 },
      { playerId: 4, position: 'BWL', matches: 5, total: 100 },
      { playerId: 5, position: null, matches: 9, total: 900 },
    ]);
    const by = (id: number) => r.find((x) => x.playerId === id)!;
    expect([by(1).rank, by(2).rank, by(3).rank, by(4).rank, by(5).rank]).toEqual([1, 2, 2, 1, null]);
    expect([by(1).ppmRank, by(2).ppmRank, by(3).ppmRank]).toEqual([1, null, 1]); // 50 per match each
  });
});

describe('history load', () => {
  it('loads players, Cricsheet-only players and player-matches idempotently', async () => {
    const { db, close, leagueId } = await seeded();
    expect(await db.select().from(playerMatch)).toHaveLength(15);
    const [b] = await db.select().from(player).where(eq(player.sportmonksId, '284'));
    expect(b).toMatchObject({ name: 'Jasprit Bumrah', position: 'BWL', imageUrl: 'b.png' });
    expect((await db.select().from(player).where(eq(player.cricsheetId, 'cs:abc')))[0]!.name).toBe('Old Timer');
    await loadHistory(db, SYSTEM, leagueId, { franchises: [], players: [], cricsheetPlayers: [], rows: [row('284', 1, 2026, '6', 999)] });
    expect(await db.select().from(playerMatch)).toHaveLength(15);
    const ranks = await seasonRankings(db, 2026);
    expect(ranks.find((r) => r.playerId === b!.id)).toMatchObject({ matches: 6, rank: 1 });
    await close();
  });
});

describe('squad sync and the pool', () => {
  it('adds new players, marks leavers, keeps overrides, and logs', async () => {
    const { db, close, seasonId, leagueId, commish, managers } = await seeded();
    const squad = (players: { id: string; pos: string | null }[]) => [{
      teamSmId: '6', franchise: null,
      players: players.map((p) => ({ sportmonksId: p.id, name: `P${p.id}`, positionName: p.pos, imageUrl: null })),
    }];
    let r = await syncSquads(db, SYSTEM, seasonId, squad([{ id: '284', pos: 'Bowler' }, { id: '777', pos: null }]), new Date('2026-12-17T00:00:00Z'));
    expect(r).toEqual({ added: 2, moved: 0, left: 0 });
    const [newbie] = await db.select().from(player).where(eq(player.sportmonksId, '777'));
    expect(newbie!.position).toBeNull();
    await setPlayerPosition(db, commish, leagueId, newbie!.id, 'WK');
    await expect(setPlayerPosition(db, managers[0]!, leagueId, newbie!.id, 'BAT')).rejects.toThrow(PermissionError);

    r = await syncSquads(db, SYSTEM, seasonId, squad([{ id: '777', pos: 'Batsman' }]), new Date('2026-12-18T00:00:00Z'));
    expect(r).toEqual({ added: 0, moved: 0, left: 1 });
    expect((await db.select().from(player).where(eq(player.id, newbie!.id)))[0]!.position).toBe('WK'); // override kept
    const pool = await listSeasonPool(db, seasonId);
    expect(pool.find((p) => p.sportmonksId === '284')!.inSquad).toBe(false);
    const sp = (await db.select().from(seasonPlayer).where(eq(seasonPlayer.playerId, newbie!.id)))[0]!;
    expect(sp.firstSeenAt).toBe('2026-12-17 00:00:00+00');
    await close();
  });

  it('manual players can be added, deactivated, and linked to a synced duplicate', async () => {
    const { db, close, seasonId, leagueId, commish } = await seeded();
    const manual = await addPlayerManually(db, commish, seasonId, { name: 'New Signing', position: 'BAT', franchiseSmId: '6' });
    await syncSquads(db, SYSTEM, seasonId, [{ teamSmId: '6', franchise: null, players: [{ sportmonksId: '888', name: 'New Signing', positionName: 'Batsman', imageUrl: 'n.png' }] }]);
    expect(await db.select().from(seasonPlayer)).toHaveLength(2);
    await linkPlayer(db, commish, leagueId, manual.id, '888');
    const rows = await db.select().from(player).where(eq(player.sportmonksId, '888'));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: manual.id, imageUrl: 'n.png' });
    expect(await db.select().from(seasonPlayer)).toHaveLength(1);
    await setPlayerActive(db, commish, seasonId, manual.id, false);
    expect((await listSeasonPool(db, seasonId))[0]!.active).toBe(false);
    await close();
  });
});

describe('projections and the player page', () => {
  it('projects from history and chance of playing, and builds the player page', async () => {
    const { db, close, seasonId } = await seeded();
    await syncSquads(db, SYSTEM, seasonId, [
      { teamSmId: '6', franchise: null, players: [{ sportmonksId: '284', name: 'Jasprit Bumrah', positionName: 'Bowler', imageUrl: null }, { sportmonksId: '555', name: 'Rookie', positionName: 'Bowler', imageUrl: null }] },
      { teamSmId: '5', franchise: null, players: [{ sportmonksId: '31', name: 'Mitchell Marsh', positionName: 'Allrounder', imageUrl: null }] },
    ]);
    const proj = await projectSeasonPool(db, seasonId);
    const id = async (sm: string) => (await db.select().from(player).where(eq(player.sportmonksId, sm)))[0]!.id;
    const bumrah = proj.get(await id('284'))!;
    expect(bumrah.chance).toBe(1);
    expect(bumrah.remainingFixtures).toBe(14); // no 2027 fixtures imported yet
    expect(bumrah.perMatch).toBeGreaterThan(90);
    expect(proj.get(await id('31'))!.chance).toBeCloseTo(1); // played every KKR match in the data
    expect(proj.get(await id('555'))!.chance).toBe(0.5);

    const page = (await getPlayerPage(db, await id('284'), seasonId))!;
    expect(page.gameLog).toHaveLength(6);
    expect(page.gameLog[0]!.opponent?.code).toBe('KKR');
    expect(page.history).toEqual([expect.objectContaining({ year: 2026, matches: 6, best: 106, worst: 101, rank: 1, catches: 6 })]);
    expect(page.headerRank).toBe(1);
    await close();
  });
});
