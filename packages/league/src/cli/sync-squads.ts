import { and, eq } from 'drizzle-orm';
import { league, season } from '@fc/db';
import { createClient, createFileArchive, fetchSeasonSquads, loadConfig } from '@fc/sportmonks';
import { SYSTEM } from '../actor';
import { syncSquads } from '../players';
import { flag, openDb, requireFlag } from './common';

// Usage: league:sync-squads --year 2027 [--league <id>] [--teams <id,id,...>]
// Pulls the IPL season squads from Sportmonks (archived raw) and syncs the league season's player pool.
// The worker runs this in its daily 03:00 ET run; this is for running it by hand.
const argv = process.argv.slice(2);
const year = Number(requireFlag(argv, 'year'));
const { db, pool } = openDb();
const leagueId = Number(flag(argv, 'league') ?? (await db.select().from(league).orderBy(league.id).limit(1))[0]?.id);
const [s] = await db.select().from(season).where(and(eq(season.leagueId, leagueId), eq(season.year, year)));
if (!s) throw new Error(`No ${year} season for league ${leagueId}`);

const { token, dataDir } = loadConfig();
const client = createClient({ token, archive: createFileArchive(dataDir) });
const now = new Date();
const { squads } = await fetchSeasonSquads(client, year, { teams: flag(argv, 'teams')?.split(','), now });
console.log(await syncSquads(db, SYSTEM, s.id, squads, now));
await pool.end();
