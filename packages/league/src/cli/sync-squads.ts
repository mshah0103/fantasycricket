import { and, eq } from 'drizzle-orm';
import { league, season } from '@fc/db';
import {
  createClient, createFileArchive, findIplLeagueId, listIplSeasons, listSeasonFixtures, loadConfig, parseSquad, paths,
  resolveSquadTeamIds,
} from '@fc/sportmonks';
import { SYSTEM } from '../actor';
import { syncSquads } from '../players';
import { flag, openDb, requireFlag } from './common';

// Usage: league:sync-squads --year 2027 [--league <id>] [--teams <id,id,...>]
// Pulls the IPL season squads from Sportmonks (archived raw) and syncs the league season's player pool.
// The worker runs this daily from M3; run it by hand until then.
const argv = process.argv.slice(2);
const year = Number(requireFlag(argv, 'year'));
const { db, pool } = openDb();
const leagueId = Number(flag(argv, 'league') ?? (await db.select().from(league).orderBy(league.id).limit(1))[0]?.id);
const [s] = await db.select().from(season).where(and(eq(season.leagueId, leagueId), eq(season.year, year)));
if (!s) throw new Error(`No ${year} season for league ${leagueId}`);

const { token, dataDir } = loadConfig();
const client = createClient({ token, archive: createFileArchive(dataDir) });
const seasons = await listIplSeasons(client, await findIplLeagueId(client));
const smSeason = seasons.find((x) => x.year === year);
if (!smSeason) throw new Error(`Sportmonks has no IPL ${year} season`);
const teamsArg = flag(argv, 'teams');
const fetched = [];
if (!teamsArg) {
  for (const x of [smSeason, ...seasons.filter((y) => y !== smSeason).sort((a, b) => b.year - a.year)]) {
    const fixtures = await listSeasonFixtures(client, x.seasonId);
    fetched.push({ ...x, fixtures });
    if (fixtures.some((f) => f.localTeamId || f.visitorTeamId)) break;
  }
}
const { teamIds } = resolveSquadTeamIds({ year, override: teamsArg?.split(','), seasons: fetched });
const now = new Date();
const squads = [];
for (const teamId of teamIds) {
  const { body } = await client.get(paths.teamSquad(teamId, smSeason.seasonId));
  const { team, players } = parseSquad(body, teamId, now.toISOString());
  squads.push({
    teamSmId: teamId,
    franchise: team ? { smTeamId: team.id, name: team.name, code: team.code, imageUrl: team.imagePath } : null,
    players: players.map((p) => ({ sportmonksId: p.id, name: p.name, positionName: p.positionName, imageUrl: p.imagePath })),
  });
}
console.log(await syncSquads(db, SYSTEM, s.id, squads, now));
await pool.end();
