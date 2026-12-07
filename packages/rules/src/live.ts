/**
 * Locks, gameweek states and the daily run clock (spec §7.4, §9, §10.2). Pure: callers pass fixture rows with
 * their Sportmonks status already grouped (pre / live / finished).
 */
export type FixtureGroup = 'pre' | 'live' | 'finished';

export interface LiveFixture {
  startingAt: string;
  /** First time a poll saw it live, if earlier than `startingAt`. */
  liveAt: string | null;
  localTeamSmId: string;
  visitorTeamSmId: string;
  group: FixtureGroup;
  /** Postponed or cancelled: it never started. */
  postponed: boolean;
}

/** When a fixture locks its players: its scheduled start, or earlier if it was seen live. Null: it never locks. */
export function fixtureLockTime(f: LiveFixture): number | null {
  const start = new Date(f.startingAt).getTime();
  const live = f.liveAt ? new Date(f.liveAt).getTime() : null;
  if (f.postponed && live === null) return null;
  return live !== null && live < start ? live : start;
}

/** Each franchise's lock time for a gameweek: the lock time of its first fixture in it (spec §7.4). */
export function franchiseLockTimes(fixtures: readonly LiveFixture[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const f of fixtures) {
    const t = fixtureLockTime(f);
    if (t === null) continue;
    for (const team of [f.localTeamSmId, f.visitorTeamSmId]) {
      const cur = out.get(team);
      if (cur === undefined || t < cur) out.set(team, t);
    }
  }
  return out;
}

/**
 * Is a player locked for the gameweek at `now`? A player whose franchise has no fixture in it never locks, unless
 * he joined after his fixture started (`forcedLockAt`, spec §7.4 mid-week additions).
 */
export function isPlayerLocked(
  franchiseSmId: string | null,
  locks: ReadonlyMap<string, number>,
  now: Date,
  forcedLockAt: string | null = null,
): boolean {
  if (forcedLockAt && new Date(forcedLockAt).getTime() <= now.getTime()) return true;
  if (!franchiseSmId) return false;
  const t = locks.get(franchiseSmId);
  return t !== undefined && t <= now.getTime();
}

export type GameweekPhase = 'upcoming' | 'live' | 'awaiting_close';

/**
 * The state a non-final gameweek should be in (spec §10.2): live once any fixture has locked, awaiting close once
 * every fixture is finished, postponed or washed out. A gameweek whose fixtures were all postponed before starting
 * waits for its window to end.
 */
export function gameweekPhase(fixtures: readonly LiveFixture[], windowEnd: string, now: Date): GameweekPhase {
  const t = now.getTime();
  const started = fixtures.some((f) => {
    const lock = fixtureLockTime(f);
    return (lock !== null && lock <= t) || (f.group !== 'pre' && !f.postponed);
  });
  const done = fixtures.length > 0 && fixtures.every((f) => f.group === 'finished' || f.postponed);
  if (done && (started || t >= new Date(windowEnd).getTime())) return 'awaiting_close';
  if (started) return 'live';
  if (fixtures.length === 0 && t >= new Date(windowEnd).getTime()) return 'awaiting_close';
  return 'upcoming';
}

const ET = 'America/New_York';

/** UTC offset (ms) of `zone` at instant `t`: local wall time minus UTC. */
function zoneOffsetMs(t: number, zone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(t));
  const get = (type: string) => Number(parts.find((p) => p.type === type)!.value);
  const wall = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return wall - Math.floor(t / 1000) * 1000;
}

/** The instant of a wall-clock time in `zone` (DST-aware). */
export function zonedTime(year: number, month: number, day: number, hour: number, zone = ET): Date {
  const guess = Date.UTC(year, month - 1, day, hour);
  let t = guess - zoneOffsetMs(guess, zone);
  t = guess - zoneOffsetMs(t, zone); // second pass settles DST edges
  return new Date(t);
}

/** The most recent 03:00 America/New_York at or before `now` (spec §9 daily run). */
export function lastDailyRunTime(now: Date, hour = 3): Date {
  const local = new Date(now.getTime() + zoneOffsetMs(now.getTime(), ET));
  const today = zonedTime(local.getUTCFullYear(), local.getUTCMonth() + 1, local.getUTCDate(), hour);
  if (today.getTime() <= now.getTime()) return today;
  const y = new Date(local.getTime() - 86_400_000);
  return zonedTime(y.getUTCFullYear(), y.getUTCMonth() + 1, y.getUTCDate(), hour);
}

/** The first 03:00 ET at or after `t`. */
export function nextDailyRunTime(t: Date, hour = 3): Date {
  const last = lastDailyRunTime(t, hour);
  if (last.getTime() === t.getTime()) return last;
  return lastDailyRunTime(new Date(last.getTime() + 26 * 3_600_000), hour);
}

/** Is a daily run due? True when none has run since the latest 03:00 ET. */
export function dailyRunDue(lastRunAt: string | null, now: Date): boolean {
  const boundary = lastDailyRunTime(now).getTime();
  return lastRunAt === null || new Date(lastRunAt).getTime() < boundary;
}

// Sportmonks fixture statuses (FIELD_MAP §1; mirrors @fc/sportmonks fieldMap, checked by a test in @fc/league).
const PRE = ['NS', 'Delayed'];
const FINISHED = ['Finished', 'Aban.', 'Cancl.', 'Postp.'];
/** Never started: postponed or cancelled. `Aban.` (abandoned after starting) keeps its partial stats. */
export const NOT_PLAYED_STATUSES: readonly string[] = ['Postp.', 'Cancl.'];

/** Unknown statuses count as live (polling fast is the safe side). */
export function fixtureGroup(status: string): FixtureGroup {
  if (PRE.includes(status)) return 'pre';
  if (FINISHED.includes(status)) return 'finished';
  return 'live';
}

/** A fixture row → the lock/phase view of it. */
export function liveFixture(f: {
  startingAt: string;
  liveAt: string | null;
  localTeamSmId: string;
  visitorTeamSmId: string;
  status: string;
  voided?: boolean;
}): LiveFixture {
  return {
    startingAt: f.startingAt,
    liveAt: f.liveAt,
    localTeamSmId: f.localTeamSmId,
    visitorTeamSmId: f.visitorTeamSmId,
    group: fixtureGroup(f.status),
    postponed: NOT_PLAYED_STATUSES.includes(f.status) || !!f.voided,
  };
}
