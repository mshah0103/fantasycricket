/** A settled regular-season matchup (half-points). */
export interface MatchResult {
  homeTeamId: number;
  awayTeamId: number;
  homePoints: number;
  awayPoints: number;
}

export interface StandingRow {
  teamId: number;
  wins: number;
  losses: number;
  ties: number;
  winPct: number;
  pointsFor: number;
  pointsAgainst: number;
  rank: number;
}

/**
 * Spec §6 standings: win percentage (a tie is half a win), then points for, then head-to-head among the tied
 * teams, then the commissioner's order (`manualOrder`, team ids, earlier = higher; else team id).
 */
export function computeStandings(teamIds: readonly number[], results: readonly MatchResult[], manualOrder: readonly number[] = []): StandingRow[] {
  const rows = new Map<number, StandingRow>(teamIds.map((id) => [id, { teamId: id, wins: 0, losses: 0, ties: 0, winPct: 0, pointsFor: 0, pointsAgainst: 0, rank: 0 }]));
  const h2h = new Map<string, number>(); // `${a}:${b}` → a's wins (+0.5 ties) over b
  for (const r of results) {
    const h = rows.get(r.homeTeamId);
    const a = rows.get(r.awayTeamId);
    if (!h || !a) continue;
    h.pointsFor += r.homePoints;
    h.pointsAgainst += r.awayPoints;
    a.pointsFor += r.awayPoints;
    a.pointsAgainst += r.homePoints;
    const hs = r.homePoints > r.awayPoints ? 1 : r.homePoints < r.awayPoints ? 0 : 0.5;
    if (hs === 1) (h.wins++, a.losses++);
    else if (hs === 0) (a.wins++, h.losses++);
    else (h.ties++, a.ties++);
    h2h.set(`${r.homeTeamId}:${r.awayTeamId}`, (h2h.get(`${r.homeTeamId}:${r.awayTeamId}`) ?? 0) + hs);
    h2h.set(`${r.awayTeamId}:${r.homeTeamId}`, (h2h.get(`${r.awayTeamId}:${r.homeTeamId}`) ?? 0) + (1 - hs));
  }
  for (const r of rows.values()) {
    const g = r.wins + r.losses + r.ties;
    r.winPct = g ? (r.wins + 0.5 * r.ties) / g : 0;
  }
  const manual = (id: number) => {
    const i = manualOrder.indexOf(id);
    return i < 0 ? 1e6 + id : i;
  };
  const list = [...rows.values()];
  // Group by (winPct, PF); inside a group, order by head-to-head score among the group, then manual order.
  list.sort((x, y) => y.winPct - x.winPct || y.pointsFor - x.pointsFor);
  const out: StandingRow[] = [];
  for (let i = 0; i < list.length; ) {
    let j = i + 1;
    while (j < list.length && list[j]!.winPct === list[i]!.winPct && list[j]!.pointsFor === list[i]!.pointsFor) j++;
    const group = list.slice(i, j);
    if (group.length > 1) {
      const score = (t: StandingRow) => group.reduce((n, o) => (o.teamId === t.teamId ? n : n + (h2h.get(`${t.teamId}:${o.teamId}`) ?? 0)), 0);
      group.sort((x, y) => score(y) - score(x) || manual(x.teamId) - manual(y.teamId));
    }
    out.push(...group);
    i = j;
  }
  out.forEach((r, k) => (r.rank = k + 1));
  return out;
}
