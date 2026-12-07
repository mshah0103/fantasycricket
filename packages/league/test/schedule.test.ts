import { describe, it, expect } from 'vitest';
import { matchup, season } from '@fc/db';
import { generateSchedule, getSeasonSchedule, LeagueError, PermissionError, publishSchedule } from '../src/index';
import { logKinds, setup } from './helpers';

describe('schedule', () => {
  it('generates an 11-gameweek round robin from a stored seed, reproducibly', async () => {
    const { db, close, seasonId, commish } = await setup();
    const r = await generateSchedule(db, commish, seasonId, 12345);
    expect(r).toEqual({ seed: 12345, rounds: 11 });
    const first = await db.select().from(matchup).orderBy(matchup.id);
    expect(first).toHaveLength(66);
    const { weeks } = await getSeasonSchedule(db, seasonId);
    expect(weeks.map((w) => w.matchups.length)).toEqual(Array(11).fill(6));
    // regenerate with the same seed replaces the draft with an identical schedule
    await generateSchedule(db, commish, seasonId, 12345);
    const second = await db.select().from(matchup).orderBy(matchup.id);
    const pairs = (ms: typeof first) => ms.map((m) => [m.gameweekNumber, m.homeTeamId, m.awayTeamId]);
    expect(pairs(second)).toEqual(pairs(first));
    expect((await db.select().from(season))[0]!.scheduleSeed).toBe(12345);
    await close();
  });

  it('picks and stores a random seed when none is given', async () => {
    const { db, close, seasonId, commish } = await setup();
    const { seed } = await generateSchedule(db, commish, seasonId);
    expect((await db.select().from(season))[0]!.scheduleSeed).toBe(seed);
    await close();
  });

  it('freezes the schedule once published', async () => {
    const { db, close, seasonId, commish, managers } = await setup({ managers: 1 });
    await expect(publishSchedule(db, commish, seasonId)).rejects.toThrow(/Generate a schedule/);
    await expect(generateSchedule(db, managers[0]!, seasonId, 1)).rejects.toThrow(PermissionError);
    await generateSchedule(db, commish, seasonId, 1);
    await publishSchedule(db, commish, seasonId);
    await expect(generateSchedule(db, commish, seasonId, 2)).rejects.toThrow(LeagueError);
    await expect(publishSchedule(db, commish, seasonId)).rejects.toThrow(LeagueError);
    expect((await logKinds(db)).slice(-2)).toEqual(['schedule_generated', 'schedule_published']);
    await close();
  });
});
