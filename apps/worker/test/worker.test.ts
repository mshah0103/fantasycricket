import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { eq } from 'drizzle-orm';
import { createTestDb } from '@fc/db/testing';
import { fixture, gameweek, jobRun, matchup, playerMatch } from '@fc/db';
import { bootstrapLeague, buildSeasonGameweeks, generateSchedule, publishSchedule, SYSTEM } from '@fc/league';
import type { ArchiveEntry, SportmonksClient } from '@fc/sportmonks';
import { lineupOf, matchProgress, pollFromBody } from '../src/poll';
import { pollDue, Worker } from '../src/worker';
import { buildScoreCatalog } from '@fc/sportmonks';

const FIX = new URL('../../../packages/sportmonks/test/fixtures/', import.meta.url);
const m63 = JSON.parse(readFileSync(new URL('ipl2025-m63-mi-dc.json', FIX), 'utf8')) as { data: Record<string, unknown> };
const scores = JSON.parse(readFileSync(new URL('scores.json', FIX), 'utf8'));
const catalog = buildScoreCatalog(scores);

describe('poll from a Sportmonks body', () => {
  it('scores every player of a finished fixture and reads the XI', () => {
    const p = pollFromBody(m63, catalog);
    expect(p.sportmonksId).toBe('65608');
    expect(p.status).toBe('Finished');
    expect(p.players!.length).toBeGreaterThanOrEqual(22);
    expect(p.players!.every((x) => Number.isInteger(x.totalHalfPoints))).toBe(true);
    const xi = lineupOf(m63.data)!;
    expect(xi.playing.length).toBe(22);
    expect(xi.substitutes.length).toBeGreaterThan(0);
    expect(matchProgress(m63.data)).toBeGreaterThan(0.5);
  });
  it('carries only status and lineups before the start', () => {
    const pre = { data: { ...m63.data, status: 'NS', batting: [], bowling: [], balls: [], runs: [] } };
    const p = pollFromBody(pre, catalog);
    expect(p.players).toBeNull();
    expect(p.progress).toBe(0);
  });
});

describe('poll schedule', () => {
  const start = '2027-04-01T14:00:00Z';
  const at = (min: number) => new Date(Date.parse(start) + min * 60_000);
  it('follows spec §11', () => {
    const f = { startingAt: start, status: 'NS', finishedAt: null, lastPolledAt: null };
    expect(pollDue(f, at(-61))).toBe(false);
    expect(pollDue(f, at(-59))).toBe(true);
    expect(pollDue({ ...f, lastPolledAt: at(-59).toISOString() }, at(-56))).toBe(false);
    expect(pollDue({ ...f, lastPolledAt: at(-59).toISOString() }, at(-54))).toBe(true);
    expect(pollDue({ ...f, status: '1st Innings', lastPolledAt: at(10).toISOString() }, at(10.4))).toBe(false);
    expect(pollDue({ ...f, status: '1st Innings', lastPolledAt: at(10).toISOString() }, at(10.6))).toBe(true);
    const fin = { ...f, status: 'Finished', finishedAt: at(200).toISOString(), lastPolledAt: at(200).toISOString() };
    expect(pollDue(fin, at(205))).toBe(false);
    expect(pollDue(fin, at(211))).toBe(true);
    expect(pollDue(fin, at(330))).toBe(false); // 2 h after finish: stop
  });
});

const START = (i: number) => new Date(Date.UTC(2027, 3, 1 + i, 14)).toISOString();
const IDS = ['65608', '70002', '70003', '70004', '70005'];

/** A fake Sportmonks: the IPL 2027 season with five fixtures, each served as a copy of the M63 scorecard. */
function fakeClient(state: { status: Map<string, string>; calls: string[] }): SportmonksClient {
  const entry = { endpoint: '', params: {}, fetchedAt: '', status: 200, file: '' } as ArchiveEntry;
  const listing = IDS.map((id, i) => ({
    id: Number(id), season_id: 99, starting_at: START(i), localteam_id: 6, visitorteam_id: 3, round: `${i + 1}th Match`, status: state.status.get(id) ?? 'NS',
  }));
  return {
    async get(path) {
      state.calls.push(path);
      if (path === '/scores') return { body: scores, entry };
      if (path === '/leagues') return { body: { data: [{ id: 1, name: 'Indian Premier League' }] }, entry };
      if (path === '/seasons') return { body: { data: [{ id: 99, league_id: 1, name: '2027' }] }, entry };
      if (path === '/seasons/99') return { body: { data: { id: 99, fixtures: listing.map((l) => ({ ...l, status: state.status.get(String(l.id)) ?? 'NS' })) } }, entry };
      if (path.startsWith('/teams/')) return { body: { data: { id: Number(path.split('/')[2]), name: 'Team', squad: [] } }, entry };
      const m = /^\/fixtures\/(\d+)$/.exec(path);
      if (m) {
        const id = m[1]!;
        const status = state.status.get(id) ?? 'NS';
        const i = IDS.indexOf(id);
        const base = { ...m63.data, id: Number(id), starting_at: START(i), status };
        const body = status === 'NS' ? { ...base, batting: [], bowling: [], balls: [], runs: [] } : base;
        return { body: { data: body }, entry };
      }
      throw new Error(`unexpected ${path}`);
    },
  };
}

describe('worker', () => {
  it('syncs fixtures daily, polls on schedule, scores provisionally and closes the gameweek in the next daily run', async () => {
    const { db, close } = await createTestDb();
    const { seasonId } = await bootstrapLeague(db, { name: 'L', year: 2027, commissionerEmail: 'c@example.com' });
    const state = { status: new Map<string, string>(), calls: [] as string[] };
    let now = new Date('2027-03-01T12:00:00Z');
    const w = new Worker({ db, client: fakeClient(state), now: () => now, log: () => {}, winProbRuns: 200 });

    await w.cycle(); // daily run: imports the five fixtures
    expect(await db.select().from(fixture)).toHaveLength(5);
    expect((await db.select().from(jobRun).where(eq(jobRun.name, 'daily')))[0]!.lastOkAt).not.toBeNull();
    await buildSeasonGameweeks(db, SYSTEM, seasonId);
    await generateSchedule(db, SYSTEM, seasonId, 1);
    await publishSchedule(db, SYSTEM, seasonId);

    // 30 min before the first fixture: a pre-match poll records the XI
    now = new Date(Date.parse(START(0)) - 30 * 60_000);
    state.calls.length = 0;
    await w.cycle();
    // (a new day, so the daily run went first) only the fixture starting within the hour is polled
    expect(state.calls.filter((c) => c.startsWith('/fixtures/'))).toEqual(['/fixtures/65608']);
    const [f1] = await db.select().from(fixture).where(eq(fixture.sportmonksId, '65608'));
    expect(f1!.xi!.playing).toHaveLength(22);

    // it finishes: points land, provisional
    state.status.set('65608', 'Finished');
    now = new Date(Date.parse(START(0)) + 4 * 3_600_000);
    await w.cycle();
    const rows = await db.select().from(playerMatch).where(eq(playerMatch.fixtureSmId, '65608'));
    expect(rows.length).toBeGreaterThanOrEqual(22);
    expect(rows.every((r) => !r.final)).toBe(true);
    expect((await db.select().from(gameweek))[0]!.state).toBe('live');

    // the rest finish; the next daily run after that re-pulls and closes GW1
    for (const id of IDS) state.status.set(id, 'Finished');
    now = new Date(Date.parse(START(4)) + 4 * 3_600_000);
    await w.cycle();
    expect((await db.select().from(gameweek))[0]!.state).toBe('awaiting_close');
    now = new Date('2027-04-06T07:05:00Z'); // 03:05 EDT
    state.calls.length = 0;
    await w.cycle();
    expect(state.calls.filter((c) => c.startsWith('/fixtures/'))).toHaveLength(5);
    expect((await db.select().from(gameweek))[0]!.state).toBe('final');
    expect((await db.select().from(playerMatch)).every((r) => r.final)).toBe(true);
    expect((await db.select().from(matchup).where(eq(matchup.gameweekNumber, 1))).every((m) => m.settledAt !== null)).toBe(true);
    await close();
  });
});
