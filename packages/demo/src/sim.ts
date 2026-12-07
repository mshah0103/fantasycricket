import { mulberry32 } from '@fc/rules';
import type { BattingStats, BowlingStats, DismissalKind, FieldingStats, PlayerMatchStats } from '@fc/scoring';

/**
 * A small, deterministic T20 simulator for the demo. A match is a ball-by-ball log fixed by its fixture id, so
 * the live demo can replay any prefix of it: the stats after `k` deliveries are always the same, and they only
 * ever grow, like a real scorecard.
 */

export type Position = 'WK' | 'BAT' | 'ALL' | 'BWL';

export interface SimPlayer {
  smId: string;
  position: Position | null;
}

export interface Delivery {
  innings: 1 | 2;
  /** Index of the over in its innings (0-based). */
  over: number;
  striker: string;
  nonStriker: string;
  bowler: string;
  extra: 'wide' | 'noball' | null;
  /** Runs off the bat (0 on a wide). */
  runs: number;
  /** Wide or no-ball penalty runs. */
  extraRuns: number;
  wicket: { kind: DismissalKind; out: string; fielder: string | null } | null;
}

export interface MatchLog {
  fixtureId: string;
  /** Batting first, then chasing. */
  innings: [{ teamSmId: string; xi: string[] }, { teamSmId: string; xi: string[] }];
  deliveries: Delivery[];
  /** Deliveries in the first innings. */
  firstInningsLength: number;
}

/** FNV-1a: a stable 32-bit hash of a string, for seeding. */
export function hash32(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** A player's underlying ability in [0, 1), fixed by his id. */
export function skill(smId: string): number {
  return mulberry32(hash32(`skill:${smId}`))();
}

const battingQuality = (p: SimPlayer) => {
  const s = skill(p.smId);
  switch (p.position) {
    case 'BAT':
    case 'WK':
      return 0.6 + 0.4 * s;
    case 'ALL':
      return 0.45 + 0.35 * s;
    default:
      return 0.12 + 0.2 * s;
  }
};

const bowlingQuality = (p: SimPlayer) => {
  const s = skill(p.smId);
  if (p.position === 'BWL') return 0.5 + 0.5 * s;
  if (p.position === 'ALL') return 0.35 + 0.45 * s;
  return 0.15;
};

/** Picks a playing XI from a squad: 1 WK, 4 BAT, 2 ALL, 4 BWL by ability with a little rotation, then any. */
export function pickXI(squad: readonly SimPlayer[], seed: number): SimPlayer[] {
  const rand = mulberry32(seed);
  const ranked = [...squad].map((p) => ({ p, r: skill(p.smId) + rand() * 0.35 })).sort((a, b) => b.r - a.r).map((x) => x.p);
  const want: Record<Position, number> = { WK: 1, BAT: 4, ALL: 2, BWL: 4 };
  const xi: SimPlayer[] = [];
  for (const p of ranked) {
    if (xi.length >= 11) break;
    if (p.position && want[p.position] > 0) {
      want[p.position]--;
      xi.push(p);
    }
  }
  for (const p of ranked) {
    if (xi.length >= 11) break;
    if (!xi.includes(p)) xi.push(p);
  }
  return xi;
}

const ORDER: Record<string, number> = { WK: 0, BAT: 0, ALL: 1, BWL: 2 };

function battingOrder(xi: readonly SimPlayer[]): SimPlayer[] {
  return [...xi].sort((a, b) => (ORDER[a.position ?? 'BWL']! - ORDER[b.position ?? 'BWL']!) || battingQuality(b) - battingQuality(a));
}

function bowlingAttack(xi: readonly SimPlayer[]): SimPlayer[] {
  const attack = [...xi].filter((p) => p.position === 'BWL' || p.position === 'ALL').sort((a, b) => bowlingQuality(b) - bowlingQuality(a));
  // Fewer than five bowlers: the best of the rest fill in.
  for (const p of [...xi].sort((a, b) => bowlingQuality(b) - bowlingQuality(a))) {
    if (attack.length >= 6) break;
    if (!attack.includes(p) && p.position !== 'WK') attack.push(p);
  }
  return attack;
}

function pickWeighted<T>(items: readonly T[], weight: (t: T) => number, rand: () => number): T {
  const total = items.reduce((n, t) => n + weight(t), 0);
  let r = rand() * total;
  for (const t of items) {
    r -= weight(t);
    if (r <= 0) return t;
  }
  return items[items.length - 1]!;
}

function simulateInnings(
  innings: 1 | 2,
  batting: readonly SimPlayer[],
  fielding: readonly SimPlayer[],
  target: number | null,
  rand: () => number,
): { deliveries: Delivery[]; total: number } {
  const order = battingOrder(batting);
  const attack = bowlingAttack(fielding);
  const keeper = fielding.find((p) => p.position === 'WK') ?? null;
  const overs = new Map<string, number>();
  const deliveries: Delivery[] = [];
  let striker = 0;
  let nonStriker = 1;
  let next = 2;
  let wickets = 0;
  let total = 0;
  let lastBowler: SimPlayer | null = null;

  for (let over = 0; over < 20 && wickets < 10; over++) {
    const options = attack.filter((p) => p !== lastBowler && (overs.get(p.smId) ?? 0) < 4);
    const bowler = options.length ? pickWeighted(options, (p) => bowlingQuality(p) ** 2, rand) : fielding.find((p) => p !== lastBowler)!;
    overs.set(bowler.smId, (overs.get(bowler.smId) ?? 0) + 1);
    lastBowler = bowler;
    const q = bowlingQuality(bowler);
    const death = over >= 16 ? 1 : 0;
    let legal = 0;
    while (legal < 6 && wickets < 10 && (target === null || total < target)) {
      const bat = order[striker]!;
      const b = battingQuality(bat);
      const d: Delivery = {
        innings, over, striker: bat.smId, nonStriker: order[nonStriker]!.smId, bowler: bowler.smId, extra: null, runs: 0, extraRuns: 0, wicket: null,
      };
      const r0 = rand();
      if (r0 < 0.035) {
        d.extra = 'wide';
        d.extraRuns = 1;
      } else if (r0 < 0.043) {
        d.extra = 'noball';
        d.extraRuns = 1;
      }
      if (d.extra !== 'wide') {
        const wicketP = d.extra === 'noball' ? 0 : 0.03 + 0.045 * (1 - b) + 0.025 * q + 0.015 * death;
        const r = rand();
        if (r < wicketP) {
          const k = rand();
          const others = fielding.filter((p) => p !== bowler);
          const anyFielder = () => (keeper && rand() < 0.18 ? keeper : others[Math.floor(rand() * others.length)]!);
          let kind: DismissalKind;
          let fielder: string | null = null;
          if (k < 0.55) {
            kind = 'caught';
            fielder = anyFielder().smId;
          } else if (k < 0.58) {
            kind = 'caught_and_bowled';
            fielder = bowler.smId;
          } else if (k < 0.75) kind = 'bowled';
          else if (k < 0.87) kind = 'lbw';
          else if (k < 0.91 && keeper) {
            kind = 'stumped';
            fielder = keeper.smId;
          } else if (k < 0.98) {
            kind = 'run_out';
            fielder = others[Math.floor(rand() * others.length)]!.smId;
          } else kind = 'hit_wicket';
          d.wicket = { kind, out: bat.smId, fielder };
        } else {
          const dot = 0.33 + 0.12 * (1 - b) + 0.08 * q - 0.08 * death;
          const four = 0.07 + 0.08 * b + 0.03 * death;
          const six = 0.015 + 0.055 * b + 0.03 * death;
          const two = 0.07;
          const three = 0.005;
          const x = rand();
          if (x < dot) d.runs = 0;
          else if (x < dot + four) d.runs = 4;
          else if (x < dot + four + six) d.runs = 6;
          else if (x < dot + four + six + two) d.runs = 2;
          else if (x < dot + four + six + two + three) d.runs = 3;
          else d.runs = 1;
        }
      }
      deliveries.push(d);
      total += d.runs + d.extraRuns;
      if (d.extra === null) legal++;
      if (d.wicket) {
        wickets++;
        if (next < order.length) striker = next++;
        else break;
      } else if (d.runs % 2 === 1) [striker, nonStriker] = [nonStriker, striker];
    }
    if (target !== null && total >= target) break;
    [striker, nonStriker] = [nonStriker, striker];
  }
  return { deliveries, total };
}

/** The full ball-by-ball log of a fixture between two XIs (home first). Deterministic in the fixture id. */
export function simulateMatch(fixtureId: string, home: { teamSmId: string; xi: SimPlayer[] }, away: { teamSmId: string; xi: SimPlayer[] }): MatchLog {
  const rand = mulberry32(hash32(`match:${fixtureId}`));
  const [first, second] = rand() < 0.5 ? [home, away] : [away, home];
  const a = simulateInnings(1, first.xi, second.xi, null, rand);
  const b = simulateInnings(2, second.xi, first.xi, a.total + 1, rand);
  return {
    fixtureId,
    innings: [
      { teamSmId: first.teamSmId, xi: first.xi.map((p) => p.smId) },
      { teamSmId: second.teamSmId, xi: second.xi.map((p) => p.smId) },
    ],
    deliveries: [...a.deliveries, ...b.deliveries],
    firstInningsLength: a.deliveries.length,
  };
}

/** Sportmonks-style status after `k` deliveries. */
export function statusAfter(log: MatchLog, k: number): string {
  if (k <= 0) return 'NS';
  if (k >= log.deliveries.length) return 'Finished';
  return k < log.firstInningsLength ? '1st Innings' : '2nd Innings';
}

/** Share of the match's 240 regulation balls bowled after `k` deliveries (1 once finished). */
export function progressAfter(log: MatchLog, k: number): number {
  if (k >= log.deliveries.length) return 1;
  return log.deliveries.slice(0, k).filter((d) => d.extra === null).length / 240;
}

/** A one-line scoreboard after `k` deliveries, e.g. "CBC 168/6 (20) · HLH 92/3 (11.2)". */
export function scoreline(log: MatchLog, k: number, codes: ReadonlyMap<string, string> = new Map()): string {
  const parts: string[] = [];
  for (const inn of [1, 2] as const) {
    const ds = log.deliveries.slice(0, k).filter((d) => d.innings === inn);
    if (!ds.length) continue;
    const runs = ds.reduce((n, d) => n + d.runs + d.extraRuns, 0);
    const wkts = ds.filter((d) => d.wicket).length;
    const legal = ds.filter((d) => d.extra === null).length;
    const team = log.innings[inn - 1]!.teamSmId;
    parts.push(`${codes.get(team) ?? team} ${runs}/${wkts} (${Math.floor(legal / 6)}${legal % 6 ? `.${legal % 6}` : ''})`);
  }
  return parts.join(' · ');
}

/** Every XI player's stats after the first `k` deliveries, in the shape the scoring package takes. */
export function statsAfter(log: MatchLog, k: number): PlayerMatchStats[] {
  const batting = new Map<string, BattingStats>();
  const bowling = new Map<string, BowlingStats>();
  const fielding = new Map<string, FieldingStats>();
  const overRuns = new Map<string, { bowler: string; legal: number; conceded: number }>();
  const field = (id: string) => {
    let f = fielding.get(id);
    if (!f) fielding.set(id, (f = { catches: 0, stumpings: 0, runOuts: 0 }));
    return f;
  };
  const bat = (id: string) => {
    let b = batting.get(id);
    if (!b) batting.set(id, (b = { runs: 0, ballsFaced: 0, fours: 0, sixes: 0, dismissal: null }));
    return b;
  };
  for (const d of log.deliveries.slice(0, k)) {
    const s = bat(d.striker);
    bat(d.nonStriker);
    if (d.extra !== 'wide') {
      s.ballsFaced++;
      s.runs += d.runs;
      if (d.runs === 4) s.fours++;
      if (d.runs === 6) s.sixes++;
    }
    let bw = bowling.get(d.bowler);
    if (!bw) bowling.set(d.bowler, (bw = { legalBalls: 0, runsConceded: 0, wickets: 0, dots: 0, maidens: 0, wideDeliveries: 0, noBallDeliveries: 0 }));
    const conceded = d.runs + d.extraRuns;
    bw.runsConceded += conceded;
    if (d.extra === 'wide') bw.wideDeliveries!++;
    if (d.extra === 'noball') bw.noBallDeliveries!++;
    if (d.extra === null) {
      bw.legalBalls++;
      if (conceded === 0) bw.dots!++;
    }
    const key = `${d.innings}:${d.over}`;
    const o = overRuns.get(key) ?? { bowler: d.bowler, legal: 0, conceded: 0 };
    o.conceded += conceded;
    if (d.extra === null) o.legal++;
    overRuns.set(key, o);
    if (d.wicket) {
      bat(d.wicket.out).dismissal = d.wicket.kind;
      if (d.wicket.kind !== 'run_out') bw.wickets++;
      if (d.wicket.fielder) {
        const f = field(d.wicket.fielder);
        if (d.wicket.kind === 'caught' || d.wicket.kind === 'caught_and_bowled') f.catches++;
        else if (d.wicket.kind === 'stumped') f.stumpings++;
        else if (d.wicket.kind === 'run_out') f.runOuts++;
      }
    }
  }
  for (const o of overRuns.values()) if (o.legal === 6 && o.conceded === 0) bowling.get(o.bowler)!.maidens!++;

  return log.innings.flatMap((inn) =>
    inn.xi.map((id) => ({
      fixtureId: log.fixtureId,
      playerId: id,
      teamId: inn.teamSmId,
      regulation: { batting: batting.get(id) ?? null, bowling: bowling.get(id) ?? null, fielding: fielding.get(id) ?? { catches: 0, stumpings: 0, runOuts: 0 } },
      superOver: null,
      flags: [],
    })),
  );
}
