import { and, eq } from 'drizzle-orm';
import { league, season } from '@fc/db';
import {
  createClient, createFileArchive, findIplLeagueId, listIplSeasons, listSeasonFixtures, loadConfig, parseMatchNumber,
} from '@fc/sportmonks';
import { SYSTEM } from '../actor';
import { importFixtures } from '../fixtures';
import { flag, openDb, requireFlag } from './common';

// Usage: league:import-fixtures --year 2027 [--league <league id>] [--source-year 2026]
// Pulls the IPL season's fixtures from Sportmonks (archived raw as usual) into the league season for --year.
// --source-year lets a dry run load another IPL season's fixtures (e.g. 2026) into the 2027 league season.
const argv = process.argv.slice(2);
const year = Number(requireFlag(argv, 'year'));
const sourceYear = Number(flag(argv, 'source-year') ?? year);
const { db, pool } = openDb();

const leagueId = Number(flag(argv, 'league') ?? (await db.select().from(league).orderBy(league.id).limit(1))[0]?.id);
const [s] = await db.select().from(season).where(and(eq(season.leagueId, leagueId), eq(season.year, year)));
if (!s) throw new Error(`No ${year} season for league ${leagueId}; run league:bootstrap first`);

const { token, dataDir } = loadConfig();
const client = createClient({ token, archive: createFileArchive(dataDir) });
const smSeason = (await listIplSeasons(client, await findIplLeagueId(client))).find((x) => x.year === sourceYear);
if (!smSeason) throw new Error(`Sportmonks has no IPL ${sourceYear} season yet`);
const listings = await listSeasonFixtures(client, smSeason.seasonId);

if (sourceYear === year && s.sportmonksSeasonId !== smSeason.seasonId) {
  await db.update(season).set({ sportmonksSeasonId: smSeason.seasonId }).where(eq(season.id, s.id));
}
const result = await importFixtures(
  db,
  SYSTEM,
  s.id,
  listings.map((f) => ({
    sportmonksId: f.fixtureId,
    matchNumber: parseMatchNumber(f.round),
    round: f.round,
    startingAt: f.startingAt,
    localTeamSmId: f.localTeamId,
    visitorTeamSmId: f.visitorTeamId,
    status: f.status,
  })),
);
console.log(`${listings.length} fixtures from Sportmonks season ${smSeason.seasonId}:`, result);
await pool.end();
