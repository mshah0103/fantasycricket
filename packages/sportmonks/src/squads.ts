import type { SportmonksClient } from './client.js';
import { findIplLeagueId, listIplSeasons, listSeasonFixtures } from './discover.js';
import { paths } from './endpoints.js';
import { parseSquad } from './players.js';
import { resolveSquadTeamIds } from './pull.js';

export interface FetchedSquad {
  teamSmId: string;
  franchise: { smTeamId: string; name: string; code: string | null; imageUrl: string | null } | null;
  players: { sportmonksId: string; name: string; positionName: string | null; imageUrl: string | null }[];
}

/**
 * The IPL season's squads (spec §7.3 daily sync), shaped for `@fc/league` `syncSquads`. Team ids come from the
 * season's fixtures, or the latest earlier season's before the fixtures are out; `teams` overrides.
 */
export async function fetchSeasonSquads(
  client: SportmonksClient,
  year: number,
  opts: { teams?: string[]; now?: Date } = {},
): Promise<{ smSeasonId: string; squads: FetchedSquad[] }> {
  const seasons = await listIplSeasons(client, await findIplLeagueId(client));
  const smSeason = seasons.find((x) => x.year === year);
  if (!smSeason) throw new Error(`Sportmonks has no IPL ${year} season`);
  const fetched = [];
  if (!opts.teams?.length) {
    for (const x of [smSeason, ...seasons.filter((y) => y !== smSeason).sort((a, b) => b.year - a.year)]) {
      const fixtures = await listSeasonFixtures(client, x.seasonId);
      fetched.push({ ...x, fixtures });
      if (fixtures.some((f) => f.localTeamId || f.visitorTeamId)) break;
    }
  }
  const { teamIds } = resolveSquadTeamIds({ year, override: opts.teams, seasons: fetched });
  const seenAt = (opts.now ?? new Date()).toISOString();
  const squads: FetchedSquad[] = [];
  for (const teamId of teamIds) {
    const { body } = await client.get(paths.teamSquad(teamId, smSeason.seasonId));
    const { team, players } = parseSquad(body, teamId, seenAt);
    squads.push({
      teamSmId: teamId,
      franchise: team ? { smTeamId: team.id, name: team.name, code: team.code, imageUrl: team.imagePath } : null,
      players: players.map((p) => ({ sportmonksId: p.id, name: p.name, positionName: p.positionName, imageUrl: p.imagePath })),
    });
  }
  return { smSeasonId: smSeason.seasonId, squads };
}
