import 'server-only';
import { currentGameweek, seasonGameweeks } from '@fc/league';
import { db } from './db';

/** The season's gameweeks and the one the page should show (`?gw=`, else the current one). */
export async function pickGameweek(seasonId: number, gwParam: string | undefined) {
  const gameweeks = await seasonGameweeks(db, seasonId);
  const wanted = Number(gwParam);
  const current = await currentGameweek(db, seasonId);
  const selected = gameweeks.find((g) => g.number === wanted) ?? current ?? gameweeks.at(-1) ?? null;
  return { gameweeks, selected };
}
