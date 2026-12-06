/** A fixture as the gameweek builder sees it. `matchNumber` null = playoff or unknown (not league stage). */
export interface ScheduleFixture {
  fixtureId: string;
  matchNumber: number | null;
  startingAt: string;
}

export interface GameweekWindow {
  number: number;
  windowStart: string;
  windowEnd: string;
  fixtureIds: string[];
}

const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;

/** 23:59:00 IST on the IST calendar date of `iso`, as a UTC ISO string. */
export function endOfIstDay(iso: string): string {
  const ist = new Date(new Date(iso).getTime() + IST_OFFSET_MS);
  const endIst = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate(), 23, 59, 0);
  return new Date(endIst - IST_OFFSET_MS).toISOString();
}

const iso = (s: string) => new Date(s).toISOString();

/**
 * Spec §6: gameweek k holds league-stage match numbers (k−1)·n+1 … k·n. Its window runs from the
 * earliest start among its fixtures to the next gameweek's window start; the last window ends at
 * 23:59 IST on the day of its last fixture.
 */
export function buildGameweeks(fixtures: readonly ScheduleFixture[], fixturesPerGameweek: number): GameweekWindow[] {
  if (!Number.isInteger(fixturesPerGameweek) || fixturesPerGameweek < 1) {
    throw new RangeError(`fixturesPerGameweek must be a positive integer, got ${fixturesPerGameweek}`);
  }
  const league = fixtures.filter((f) => f.matchNumber !== null);
  const seen = new Set<number>();
  for (const f of league) {
    if (seen.has(f.matchNumber!)) throw new Error(`duplicate match number ${f.matchNumber}`);
    seen.add(f.matchNumber!);
  }
  league.sort((a, b) => a.matchNumber! - b.matchNumber!);

  const groups: ScheduleFixture[][] = [];
  for (let i = 0; i < league.length; i += fixturesPerGameweek) groups.push(league.slice(i, i + fixturesPerGameweek));

  const starts = groups.map((g) => g.map((f) => iso(f.startingAt)).sort()[0]!);
  return groups.map((g, k) => {
    const last = g.map((f) => iso(f.startingAt)).sort().at(-1)!;
    return {
      number: k + 1,
      windowStart: starts[k]!,
      windowEnd: k + 1 < groups.length ? starts[k + 1]! : endOfIstDay(last),
      fixtureIds: g.map((f) => f.fixtureId),
    };
  });
}

/** The gameweek whose window contains `startingAt` (start inclusive, end exclusive; the last end inclusive). */
export function gameweekForStart(
  windows: readonly Pick<GameweekWindow, 'number' | 'windowStart' | 'windowEnd'>[],
  startingAt: string,
): number | null {
  const t = new Date(startingAt).getTime();
  const sorted = [...windows].sort((a, b) => a.number - b.number);
  for (let i = 0; i < sorted.length; i++) {
    const w = sorted[i]!;
    const s = new Date(w.windowStart).getTime();
    const e = new Date(w.windowEnd).getTime();
    const isLast = i === sorted.length - 1;
    if (t >= s && (t < e || (isLast && t === e))) return w.number;
  }
  return null;
}
