import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { fixture, franchise, player, playerMatch, roster, season, seasonPlayer, team, type Db } from '@fc/db';
import { chanceOfPlaying, DEFAULT_PARAMS, perMatchProjection, projectionRange } from '@fc/projections';
import { rankByPosition, type Ranked } from './ranking';

/** Chance of playing for a player with no IPL history (spec §12.4: "set from the backtest"; revisit with it). */
export const NEW_PLAYER_CHANCE = 0.5;
/** League fixtures per franchise when the season's fixtures aren't imported yet: 70 × 2 / 10. */
export const DEFAULT_FRANCHISE_FIXTURES = 14;
const PRE_MATCH = ['NS', 'Delayed'];

export async function franchiseNames(db: Db): Promise<Map<string, { name: string; code: string | null }>> {
  return new Map((await db.select().from(franchise)).map((f) => [f.smTeamId, { name: f.name, code: f.code }]));
}

/** Season totals per player with positional ranks (spec §12.2). */
export async function seasonRankings(db: Db, year: number): Promise<(Ranked & { name: string; imageUrl: string | null; teamSmId: string | null })[]> {
  const rows = await db
    .select({
      playerId: playerMatch.playerId,
      matches: sql<number>`count(*)::int`,
      total: sql<number>`sum(${playerMatch.totalHalfPoints})::int`,
      teamSmId: sql<string | null>`(array_agg(${playerMatch.teamSmId} order by ${playerMatch.startingAt} desc))[1]`,
    })
    .from(playerMatch)
    .where(eq(playerMatch.year, year))
    .groupBy(playerMatch.playerId);
  if (rows.length === 0) return [];
  const players = new Map(
    (await db.select().from(player).where(inArray(player.id, rows.map((r) => r.playerId)))).map((p) => [p.id, p]),
  );
  return rankByPosition(rows.map((r) => ({ ...r, position: players.get(r.playerId)?.position ?? null }))).map((r) => ({
    ...r,
    name: players.get(r.playerId)?.name ?? '?',
    imageUrl: players.get(r.playerId)?.imageUrl ?? null,
    teamSmId: rows.find((x) => x.playerId === r.playerId)?.teamSmId ?? null,
  }));
}

export async function historyYears(db: Db): Promise<number[]> {
  return (await db.selectDistinct({ year: playerMatch.year }).from(playerMatch).orderBy(desc(playerMatch.year))).map((r) => r.year);
}

export interface Projection {
  /** Expected half-points in one match he is scheduled for, including the chance of playing. */
  perMatch: number;
  chance: number;
  remainingFixtures: number;
  restOfSeason: number;
  range: { low: number; high: number } | null;
}

/** Projections for every player in the season pool (spec §12.4). Advisory only. */
export async function projectSeasonPool(db: Db, seasonId: number): Promise<Map<number, Projection>> {
  return (await projectionModel(db, seasonId)).projections;
}

export interface ProjectionModel {
  projections: Map<number, Projection>;
  /** Each pool player's past IPL match scores (half-points), oldest → newest. */
  histories: Map<number, number[]>;
  /** Every past match score by position (key '?' = no position), for blending (spec §12.4 win probability). */
  positionScores: Map<string, number[]>;
  /** Per-match projection before the chance of playing. */
  base: Map<number, number>;
}

/** Projections plus the score histories the win-probability simulation draws from. */
export async function projectionModel(db: Db, seasonId: number): Promise<ProjectionModel> {
  const empty: ProjectionModel = { projections: new Map(), histories: new Map(), positionScores: new Map(), base: new Map() };
  const [s] = await db.select().from(season).where(eq(season.id, seasonId));
  if (!s) return empty;
  const pool = await db
    .select({ playerId: seasonPlayer.playerId, franchiseSmId: seasonPlayer.franchiseSmId, position: player.position })
    .from(seasonPlayer)
    .innerJoin(player, eq(player.id, seasonPlayer.playerId))
    .where(and(eq(seasonPlayer.seasonId, seasonId), eq(seasonPlayer.active, true)));
  const rows = await db
    .select({
      playerId: playerMatch.playerId,
      fixtureSmId: playerMatch.fixtureSmId,
      year: playerMatch.year,
      startingAt: playerMatch.startingAt,
      teamSmId: playerMatch.teamSmId,
      total: playerMatch.totalHalfPoints,
      position: player.position,
    })
    .from(playerMatch)
    .innerJoin(player, eq(player.id, playerMatch.playerId))
    .where(sql`${playerMatch.year} <= ${s.year}`)
    .orderBy(asc(playerMatch.startingAt), asc(playerMatch.fixtureSmId));

  const positionScores = new Map<string, number[]>();
  const posAcc = new Map<string, { sum: number; n: number }>();
  const all = { sum: 0, n: 0 };
  const hist = new Map<number, typeof rows>();
  const teamFixtures = new Map<string, string[]>(); // `${year}:${team}` → fixture ids in order
  for (const r of rows) {
    const a = posAcc.get(r.position ?? '?') ?? { sum: 0, n: 0 };
    a.sum += r.total;
    a.n++;
    posAcc.set(r.position ?? '?', a);
    const ps = positionScores.get(r.position ?? '?') ?? [];
    ps.push(r.total);
    positionScores.set(r.position ?? '?', ps);
    all.sum += r.total;
    all.n++;
    const hl = hist.get(r.playerId);
    if (hl) hl.push(r);
    else hist.set(r.playerId, [r]);
    const k = `${r.year}:${r.teamSmId}`;
    const list = teamFixtures.get(k) ?? [];
    if (list.at(-1) !== r.fixtureSmId) list.push(r.fixtureSmId);
    teamFixtures.set(k, list);
  }
  const posMean = (p: string | null) => {
    const a = posAcc.get(p ?? '?');
    return a && a.n ? a.sum / a.n : all.n ? all.sum / all.n : 0;
  };

  const fxs = await db.select().from(fixture).where(eq(fixture.seasonId, seasonId));
  const remaining = (team: string | null) => {
    if (fxs.length === 0) return DEFAULT_FRANCHISE_FIXTURES;
    if (!team) return 0;
    return fxs.filter((f) => f.matchNumber !== null && PRE_MATCH.includes(f.status) && (f.localTeamSmId === team || f.visitorTeamSmId === team)).length;
  };

  const out = new Map<number, Projection>();
  const histories = new Map<number, number[]>();
  const baseMap = new Map<number, number>();
  for (const p of pool) {
    const h = hist.get(p.playerId) ?? [];
    const scores = h.map((r) => r.total);
    histories.set(p.playerId, scores);
    const base = perMatchProjection(scores, posMean(p.position), DEFAULT_PARAMS);
    let chance = NEW_PLAYER_CHANCE;
    const last = h.at(-1);
    if (last) {
      const played = new Set(h.map((r) => r.fixtureSmId));
      const teamList = teamFixtures.get(`${last.year}:${last.teamSmId}`) ?? [];
      chance = chanceOfPlaying(teamList.map((f) => played.has(f))) ?? NEW_PLAYER_CHANCE;
    }
    const n = remaining(p.franchiseSmId);
    out.set(p.playerId, {
      perMatch: base * chance,
      chance,
      remainingFixtures: n,
      restOfSeason: base * chance * n,
      range: projectionRange(scores, DEFAULT_PARAMS),
    });
    baseMap.set(p.playerId, base);
  }
  return { projections: out, histories, positionScores, base: baseMap };
}

/** The season pool for the player list and draft prep. */
export async function listSeasonPool(db: Db, seasonId: number) {
  const [s] = await db.select().from(season).where(eq(season.id, seasonId));
  if (!s) return [];
  const pool = await db
    .select({ sp: seasonPlayer, p: player })
    .from(seasonPlayer)
    .innerJoin(player, eq(player.id, seasonPlayer.playerId))
    .where(eq(seasonPlayer.seasonId, seasonId))
    .orderBy(asc(player.name));
  const [projections, lastSeason, thisSeason, teams, owners] = await Promise.all([
    projectSeasonPool(db, seasonId),
    seasonRankings(db, s.year - 1),
    seasonRankings(db, s.year),
    franchiseNames(db),
    seasonOwners(db, seasonId),
  ]);
  const last = new Map(lastSeason.map((r) => [r.playerId, r]));
  const cur = new Map(thisSeason.map((r) => [r.playerId, r]));
  return pool.map(({ sp, p }) => ({
    playerId: p.id,
    name: p.name,
    position: p.position,
    imageUrl: p.imageUrl,
    manual: p.manual,
    sportmonksId: p.sportmonksId,
    franchise: sp.franchiseSmId ? (teams.get(sp.franchiseSmId) ?? null) : null,
    franchiseSmId: sp.franchiseSmId,
    inSquad: sp.inSquad,
    active: sp.active,
    lastSeason: last.get(p.id) ?? null,
    thisSeason: cur.get(p.id) ?? null,
    projection: projections.get(p.id) ?? null,
    owner: owners.get(p.id) ?? null,
  }));
}

/** Active roster owner of each player this season: player id → { teamId, name }. */
export async function seasonOwners(db: Db, seasonId: number): Promise<Map<number, { teamId: number; name: string }>> {
  const rows = await db
    .select({ playerId: roster.playerId, teamId: roster.teamId, name: team.name })
    .from(roster)
    .innerJoin(team, eq(team.id, roster.teamId))
    .where(and(eq(roster.seasonId, seasonId), sql`${roster.droppedAt} is null`));
  return new Map(rows.map((r) => [r.playerId, { teamId: r.teamId, name: r.name }]));
}

type PhaseStats = {
  batting: { runs: number; ballsFaced: number; fours: number; sixes: number; dismissal: string | null } | null;
  bowling: { legalBalls: number; runsConceded: number; wickets: number; dots: number | null; maidens: number | null } | null;
  fielding: { catches: number; stumpings: number; runOuts: number };
};
type Stats = { regulation: PhaseStats; superOver: PhaseStats | null };

/** Batting/bowling/fielding numbers for display: regulation plus Super Over events. */
export function matchLine(statsJson: unknown) {
  const s = statsJson as Stats;
  const phases = [s.regulation, s.superOver].filter((p): p is PhaseStats => !!p);
  const sum = (f: (p: PhaseStats) => number | null | undefined) => phases.reduce((n, p) => n + (f(p) ?? 0), 0);
  const batted = phases.some((p) => p.batting);
  const bowled = phases.some((p) => p.bowling);
  return {
    batted,
    runs: sum((p) => p.batting?.runs),
    balls: sum((p) => p.batting?.ballsFaced),
    fours: sum((p) => p.batting?.fours),
    sixes: sum((p) => p.batting?.sixes),
    bowled,
    legalBalls: sum((p) => p.bowling?.legalBalls),
    runsConceded: sum((p) => p.bowling?.runsConceded),
    wickets: sum((p) => p.bowling?.wickets),
    dots: sum((p) => p.bowling?.dots),
    maidens: sum((p) => p.bowling?.maidens),
    catches: sum((p) => p.fielding.catches),
    stumpings: sum((p) => p.fielding.stumpings),
    runOuts: sum((p) => p.fielding.runOuts),
  };
}

export type MatchLine = ReturnType<typeof matchLine>;

/** Player page (spec §12.1): header, game log (newest first) and per-season history with positional ranks. */
export async function getPlayerPage(db: Db, playerId: number, seasonId: number | null) {
  const [p] = await db.select().from(player).where(eq(player.id, playerId));
  if (!p) return null;
  const teams = await franchiseNames(db);
  const matches = await db.select().from(playerMatch).where(eq(playerMatch.playerId, playerId)).orderBy(desc(playerMatch.startingAt));
  const gameLog = matches.map((m) => ({
    id: m.id,
    fixtureSmId: m.fixtureSmId,
    year: m.year,
    startingAt: m.startingAt,
    round: m.round,
    team: teams.get(m.teamSmId) ?? null,
    opponent: m.opponentSmId ? (teams.get(m.opponentSmId) ?? null) : null,
    totalHalfPoints: m.totalHalfPoints,
    rulesVersion: m.rulesVersion,
    final: m.final,
    line: matchLine(m.stats),
    components: m.components as { phase: string; code: string; quantity: number; halfPoints: number }[],
    flags: m.flags as { code: string; detail: string }[],
  }));

  const years = [...new Set(matches.map((m) => m.year))].sort((a, b) => b - a);
  const ranksByYear = new Map<number, Ranked | undefined>();
  for (const y of years) ranksByYear.set(y, (await seasonRankings(db, y)).find((r) => r.playerId === playerId));
  const history = years.map((y) => {
    const ms = gameLog.filter((g) => g.year === y);
    const tot = ms.reduce((n, g) => n + g.totalHalfPoints, 0);
    const lines = ms.map((g) => g.line);
    const add = (k: keyof MatchLine) => lines.reduce((n, l) => n + (l[k] as number), 0);
    return {
      year: y,
      matches: ms.length,
      totalHalfPoints: tot,
      perMatch: ms.length ? tot / ms.length : 0,
      best: Math.max(...ms.map((g) => g.totalHalfPoints)),
      worst: Math.min(...ms.map((g) => g.totalHalfPoints)),
      runs: add('runs'), balls: add('balls'), fours: add('fours'), sixes: add('sixes'),
      wickets: add('wickets'), legalBalls: add('legalBalls'), runsConceded: add('runsConceded'),
      catches: add('catches'), stumpings: add('stumpings'), runOuts: add('runOuts'),
      rank: ranksByYear.get(y)?.rank ?? null,
    };
  });
  const career = {
    matches: gameLog.length,
    totalHalfPoints: gameLog.reduce((n, g) => n + g.totalHalfPoints, 0),
    best: gameLog.length ? Math.max(...gameLog.map((g) => g.totalHalfPoints)) : 0,
    worst: gameLog.length ? Math.min(...gameLog.map((g) => g.totalHalfPoints)) : 0,
  };

  let pool: { franchiseSmId: string | null; inSquad: boolean; active: boolean } | null = null;
  let projection: Projection | null = null;
  let currentYear: number | null = null;
  if (seasonId !== null) {
    const [sp] = await db.select().from(seasonPlayer).where(and(eq(seasonPlayer.seasonId, seasonId), eq(seasonPlayer.playerId, playerId)));
    pool = sp ? { franchiseSmId: sp.franchiseSmId, inSquad: sp.inSquad, active: sp.active } : null;
    projection = (await projectSeasonPool(db, seasonId)).get(playerId) ?? null;
    currentYear = (await db.select({ y: season.year }).from(season).where(eq(season.id, seasonId)))[0]?.y ?? null;
  }
  const currentRank = currentYear !== null ? (ranksByYear.get(currentYear) ?? ranksByYear.get(currentYear - 1)) : undefined;
  return {
    player: p,
    franchise: pool?.franchiseSmId ? (teams.get(pool.franchiseSmId) ?? null) : (gameLog[0]?.team ?? null),
    pool,
    projection,
    headerRank: currentRank?.rank ?? null,
    headerRankYear: currentRank ? (ranksByYear.get(currentYear!) ? currentYear : currentYear! - 1) : null,
    gameLog,
    history,
    career,
  };
}
