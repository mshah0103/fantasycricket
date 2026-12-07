import { existsSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { league } from '@fc/db';
import { findRepoRoot, parseMatchNumber } from '@fc/sportmonks';
import { SYSTEM } from '../actor';
import { loadHistory, type HistoryRowInput } from '../players';
import { flag, openDb } from './common';

// Usage: league:load-history [--league <id>]
// Reads data/history: ipl-<year>.jsonl (sm:build-history + cs:import), players.json and teams.json
// (sm:build-players), cricsheet-unresolved.json (cs:import; names for unlinked 2008–2012 players).
const argv = process.argv.slice(2);
const dir = join(resolve(findRepoRoot(), process.env.FC_DATA_DIR || 'data'), 'history');
const readJson = async <T>(f: string, dflt: T): Promise<T> => (existsSync(join(dir, f)) ? (JSON.parse(await readFile(join(dir, f), 'utf8')) as T) : dflt);

const players = await readJson<{ id: string; name: string; positionName: string | null; imagePath: string | null }[]>('players.json', []);
const teams = await readJson<{ id: string; name: string; code: string | null; imagePath: string | null }[]>('teams.json', []);
const unresolved = await readJson<{ csId: string; name: string }[]>('cricsheet-unresolved.json', []);
if (!players.length) console.warn('players.json missing or empty: run pnpm sm:build-players first for names, positions and photos');

const rows: HistoryRowInput[] = [];
for (const f of (await readdir(dir)).filter((f) => /^ipl-\d{4}\.jsonl$/.test(f)).sort()) {
  const year = Number(f.slice(4, 8));
  for (const line of (await readFile(join(dir, f), 'utf8')).split('\n')) {
    if (!line.trim()) continue;
    const r = JSON.parse(line);
    const { meta, stats, score } = r;
    const opp = stats.teamId === meta.localTeamId ? meta.visitorTeamId : stats.teamId === meta.visitorTeamId ? meta.localTeamId : null;
    rows.push({
      playerKey: stats.playerId,
      fixtureSmId: meta.fixtureId,
      year,
      startingAt: meta.startingAt,
      round: meta.round,
      matchNumber: parseMatchNumber(meta.round),
      teamSmId: stats.teamId,
      opponentSmId: opp,
      totalHalfPoints: score.totalHalfPoints,
      rulesVersion: score.rulesVersion,
      stats: { regulation: stats.regulation, superOver: stats.superOver },
      components: score.components,
      flags: score.flags,
    });
  }
}

const { db, pool } = openDb();
const leagueId = Number(flag(argv, 'league') ?? (await db.select().from(league).orderBy(league.id).limit(1))[0]?.id);
const csIds = new Set(rows.map((r) => r.playerKey).filter((k) => k.startsWith('cs:')));
const result = await loadHistory(db, SYSTEM, leagueId, {
  franchises: teams.map((t) => ({ smTeamId: t.id, name: t.name, code: t.code, imageUrl: t.imagePath })),
  players: players.map((p) => ({ sportmonksId: p.id, name: p.name, positionName: p.positionName, imageUrl: p.imagePath })),
  cricsheetPlayers: unresolved.filter((u) => csIds.has(u.csId) || csIds.has(`cs:${u.csId}`)).map((u) => ({ cricsheetId: u.csId.startsWith('cs:') ? u.csId : `cs:${u.csId}`, name: u.name })),
  rows,
});
console.log(result);
await pool.end();
