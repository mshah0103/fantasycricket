import { describe, it, expect } from 'vitest';
import {
  dailyRunDue, fixtureLockTime, franchiseLockTimes, gameweekPhase, isPlayerLocked, lastDailyRunTime, nextDailyRunTime,
  type LiveFixture,
} from '../src/index';

const fx = (o: Partial<LiveFixture> = {}): LiveFixture => ({
  startingAt: '2027-04-01T14:00:00.000Z',
  liveAt: null,
  localTeamSmId: 'A',
  visitorTeamSmId: 'B',
  group: 'pre',
  postponed: false,
  ...o,
});

describe('locks', () => {
  it('locks at the scheduled start, or earlier if seen live; a postponed fixture never locks', () => {
    expect(fixtureLockTime(fx())).toBe(Date.parse('2027-04-01T14:00:00Z'));
    expect(fixtureLockTime(fx({ liveAt: '2027-04-01T13:50:00Z' }))).toBe(Date.parse('2027-04-01T13:50:00Z'));
    expect(fixtureLockTime(fx({ liveAt: '2027-04-01T14:30:00Z' }))).toBe(Date.parse('2027-04-01T14:00:00Z'));
    expect(fixtureLockTime(fx({ postponed: true }))).toBeNull();
  });
  it("uses each franchise's first fixture of the gameweek", () => {
    const locks = franchiseLockTimes([
      fx({ startingAt: '2027-04-03T14:00:00Z', localTeamSmId: 'A', visitorTeamSmId: 'C' }),
      fx({ startingAt: '2027-04-01T14:00:00Z' }),
    ]);
    expect(locks.get('A')).toBe(Date.parse('2027-04-01T14:00:00Z'));
    expect(locks.get('C')).toBe(Date.parse('2027-04-03T14:00:00Z'));
    const before = new Date('2027-04-01T13:59:59Z');
    const after = new Date('2027-04-01T14:00:00Z');
    expect(isPlayerLocked('A', locks, before)).toBe(false);
    expect(isPlayerLocked('A', locks, after)).toBe(true);
    expect(isPlayerLocked('C', locks, after)).toBe(false);
    expect(isPlayerLocked('Z', locks, new Date('2027-05-01T00:00:00Z'))).toBe(false); // no fixture: never locks
    expect(isPlayerLocked('Z', locks, after, '2027-04-01T13:00:00Z')).toBe(true); // joined after his fixture
  });
});

describe('gameweek phase', () => {
  const end = '2027-04-05T18:29:00Z';
  it('goes upcoming → live → awaiting close', () => {
    const fs = [fx(), fx({ startingAt: '2027-04-02T14:00:00Z', localTeamSmId: 'C', visitorTeamSmId: 'D' })];
    expect(gameweekPhase(fs, end, new Date('2027-04-01T00:00:00Z'))).toBe('upcoming');
    expect(gameweekPhase(fs, end, new Date('2027-04-01T14:00:00Z'))).toBe('live');
    expect(gameweekPhase([fx({ group: 'finished' }), fs[1]!], end, new Date('2027-04-01T20:00:00Z'))).toBe('live');
    expect(gameweekPhase([fx({ group: 'finished' }), fx({ group: 'finished', postponed: false })], end, new Date('2027-04-02T20:00:00Z'))).toBe('awaiting_close');
  });
  it('counts a postponed fixture as done', () => {
    const fs = [fx({ group: 'finished' }), fx({ postponed: true, group: 'finished' })];
    expect(gameweekPhase(fs, end, new Date('2027-04-01T20:00:00Z'))).toBe('awaiting_close');
    // everything postponed before starting: waits for the window to end
    const all = [fx({ postponed: true, group: 'finished' })];
    expect(gameweekPhase(all, end, new Date('2027-04-01T20:00:00Z'))).toBe('upcoming');
    expect(gameweekPhase(all, end, new Date('2027-04-06T00:00:00Z'))).toBe('awaiting_close');
  });
});

describe('daily run clock (03:00 America/New_York)', () => {
  it('finds the latest 03:00 ET, across DST', () => {
    // April: EDT (UTC−4) → 07:00Z
    expect(lastDailyRunTime(new Date('2027-04-10T12:00:00Z')).toISOString()).toBe('2027-04-10T07:00:00.000Z');
    expect(lastDailyRunTime(new Date('2027-04-10T06:59:00Z')).toISOString()).toBe('2027-04-09T07:00:00.000Z');
    // January: EST (UTC−5) → 08:00Z
    expect(lastDailyRunTime(new Date('2027-01-10T12:00:00Z')).toISOString()).toBe('2027-01-10T08:00:00.000Z');
    // DST starts 2027-03-14: the run on the 14th is at 07:00Z, on the 13th at 08:00Z
    expect(lastDailyRunTime(new Date('2027-03-14T10:00:00Z')).toISOString()).toBe('2027-03-14T07:00:00.000Z');
    expect(lastDailyRunTime(new Date('2027-03-14T06:00:00Z')).toISOString()).toBe('2027-03-13T08:00:00.000Z');
  });
  it('gives the next run and whether one is due', () => {
    expect(nextDailyRunTime(new Date('2027-04-10T12:00:00Z')).toISOString()).toBe('2027-04-11T07:00:00.000Z');
    expect(nextDailyRunTime(new Date('2027-04-10T07:00:00Z')).toISOString()).toBe('2027-04-10T07:00:00.000Z');
    expect(dailyRunDue(null, new Date())).toBe(true);
    expect(dailyRunDue('2027-04-10T07:00:01Z', new Date('2027-04-10T12:00:00Z'))).toBe(false);
    expect(dailyRunDue('2027-04-10T06:00:00Z', new Date('2027-04-10T12:00:00Z'))).toBe(true);
  });
});
