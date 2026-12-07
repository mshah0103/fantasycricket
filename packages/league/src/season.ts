import { desc, eq } from 'drizzle-orm';
import { season, type Db } from '@fc/db';
import { LeagueError } from './actor';

export async function getSeason(db: Db, seasonId: number) {
  const [s] = await db.select().from(season).where(eq(season.id, seasonId));
  if (!s) throw new LeagueError(`No season ${seasonId}`);
  return s;
}

/** The league's most recent season. */
export async function currentSeason(db: Db, leagueId: number) {
  const [s] = await db.select().from(season).where(eq(season.leagueId, leagueId)).orderBy(desc(season.year)).limit(1);
  return s ?? null;
}
