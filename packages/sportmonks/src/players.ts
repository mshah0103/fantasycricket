import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ArchiveEntry, RawArchive } from './archive.js';

/** A player as the league app needs him: identity, Sportmonks position label and photo. */
export interface DirectoryPlayer {
  id: string;
  name: string;
  positionName: string | null;
  imagePath: string | null;
  /** Team of his latest appearance (fixture lineup or squad). */
  teamId: string | null;
  /** UTC ISO time of the source that last described him. */
  seenAt: string;
}

export interface DirectoryTeam {
  id: string;
  name: string;
  code: string | null;
  imagePath: string | null;
}

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => !!x && typeof x === 'object' && !Array.isArray(x);
const unwrap = (x: unknown): unknown => (isObj(x) && 'data' in x ? x.data : x);
const str = (x: unknown): string => (x === null || x === undefined ? '' : String(x));
const orNull = (x: unknown): string | null => (str(x) === '' ? null : str(x));
const list = (x: unknown): Obj[] => {
  const v = unwrap(x);
  return Array.isArray(v) ? v.filter(isObj) : [];
};

function playerFromResource(p: Obj, teamId: string | null, seenAt: string): DirectoryPlayer | null {
  const id = str(p.id);
  if (!id) return null;
  const pos = isObj(p.position) ? p.position : null;
  return {
    id,
    name: str(p.fullname) || [str(p.firstname), str(p.lastname)].filter(Boolean).join(' ') || id,
    positionName: orNull(pos?.name),
    imagePath: orNull(p.image_path),
    teamId,
    seenAt,
  };
}

/** Players (from `lineup`) and teams (from `balls[].team`) described by one fixture body. */
export function directoryFromFixture(raw: unknown): { players: DirectoryPlayer[]; teams: DirectoryTeam[] } {
  const d = unwrap(raw);
  if (!isObj(d)) return { players: [], teams: [] };
  const seenAt = str(d.starting_at);
  const players: DirectoryPlayer[] = [];
  for (const p of list(d.lineup)) {
    const pivot = isObj(p.lineup) ? p.lineup : {};
    const pl = playerFromResource(p, orNull(pivot.team_id), seenAt);
    if (pl) players.push(pl);
  }
  const teams = new Map<string, DirectoryTeam>();
  for (const b of list(d.balls)) {
    const t = isObj(b.team) ? b.team : null;
    if (t && str(t.id)) teams.set(str(t.id), { id: str(t.id), name: str(t.name), code: orNull(t.code), imagePath: orNull(t.image_path) });
  }
  return { players, teams: [...teams.values()] };
}

/** Squad players of `GET /teams/:id/squad/:season` (body `{data: {squad: [...]}}`, tolerant of wrappers). */
export function parseSquad(raw: unknown, teamId: string, seenAt: string): { team: DirectoryTeam | null; players: DirectoryPlayer[] } {
  const d = unwrap(raw);
  let rows: Obj[] = [];
  let team: DirectoryTeam | null = null;
  if (Array.isArray(d)) rows = d.filter(isObj);
  else if (isObj(d)) {
    rows = list(d.squad);
    if (str(d.id)) team = { id: str(d.id), name: str(d.name), code: orNull(d.code), imagePath: orNull(d.image_path) };
  }
  const players = rows.map((p) => playerFromResource(p, teamId, seenAt)).filter((p): p is DirectoryPlayer => p !== null);
  return { team, players };
}

/** Later sources win; a later source with no position or photo keeps the earlier value. */
export function mergePlayer(old: DirectoryPlayer | undefined, next: DirectoryPlayer): DirectoryPlayer {
  if (!old) return next;
  const [early, late] = old.seenAt <= next.seenAt ? [old, next] : [next, old];
  return {
    ...late,
    positionName: late.positionName ?? early.positionName,
    imagePath: late.imagePath ?? early.imagePath,
    teamId: late.teamId ?? early.teamId,
  };
}

/**
 * Scans the raw archive (latest 2xx body per fixture and per squad) and writes `players.json` and `teams.json`
 * into `outDir`, sorted by id. Squads count as seen at their fetch time.
 */
export async function buildDirectory(archive: RawArchive, outDir: string) {
  const latest = new Map<string, ArchiveEntry>();
  for await (const e of archive.entries()) {
    if (e.status < 200 || e.status >= 300) continue;
    if (!/^\/fixtures\/\d+$/.test(e.endpoint) && !/^\/teams\/\d+\/squad\/\d+$/.test(e.endpoint)) continue;
    const cur = latest.get(e.endpoint);
    if (!cur || e.fetchedAt >= cur.fetchedAt) latest.set(e.endpoint, e);
  }
  const players = new Map<string, DirectoryPlayer>();
  const teams = new Map<string, DirectoryTeam>();
  for (const e of latest.values()) {
    const body = await archive.readBody(e);
    const squad = /^\/teams\/(\d+)\/squad\/\d+$/.exec(e.endpoint);
    const found = squad ? parseSquad(body, squad[1]!, e.fetchedAt) : directoryFromFixture(body);
    for (const p of found.players) players.set(p.id, mergePlayer(players.get(p.id), p));
    const ts = 'teams' in found ? found.teams : found.team ? [found.team] : [];
    for (const t of ts) if (t.name) teams.set(t.id, t);
  }
  const byId = (a: { id: string }, b: { id: string }) => Number(a.id) - Number(b.id);
  const p = [...players.values()].sort(byId);
  const t = [...teams.values()].sort(byId);
  await mkdir(outDir, { recursive: true });
  await writeFile(join(outDir, 'players.json'), JSON.stringify(p, null, 1) + '\n');
  await writeFile(join(outDir, 'teams.json'), JSON.stringify(t, null, 1) + '\n');
  return { players: p.length, teams: t.length };
}
