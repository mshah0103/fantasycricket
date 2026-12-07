import Link from 'next/link';
import { playoffBracket, seasonStandings } from '@fc/league';
import { Card } from '@/components/card';
import { db } from '@/lib/db';
import { pts } from '@/lib/format';
import { getViewerLeague } from '@/lib/viewer';

export default async function StandingsPage() {
  const { overview, myTeam } = await getViewerLeague();
  if (!overview.season) return <Card title="Standings"><p className="text-sm text-zinc-500">No season yet.</p></Card>;
  const [rows, bracket] = await Promise.all([seasonStandings(db, overview.season.id), playoffBracket(db, overview.season.id)]);
  const champion = bracket.champion ? overview.teams.find((t) => t.id === bracket.champion)?.name : null;
  return (
    <>
    {champion && <p className="rounded-lg bg-amber-50 p-3 text-center text-sm font-semibold text-amber-900 dark:bg-amber-950 dark:text-amber-200">🏆 {champion} are the champions</p>}
    <Card title="Standings">
      <table className="w-full text-sm">
        <thead className="text-left text-xs text-zinc-500">
          <tr>
            <th className="py-1 pr-2">#</th>
            <th className="py-1">Team</th>
            <th className="py-1 text-right">W-L-T</th>
            <th className="py-1 text-right">PF</th>
            <th className="py-1 text-right">PA</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
          {rows.map((r) => (
            <tr key={r.teamId} className={`${r.teamId === myTeam?.id ? 'font-semibold' : ''} ${r.rank === 6 ? 'border-b-2 border-b-zinc-400 dark:border-b-zinc-500' : ''}`}>
              <td className="py-1.5 pr-2 tabular-nums">{r.rank}</td>
              <td className="py-1.5">{r.name}</td>
              <td className="py-1.5 text-right tabular-nums">{r.wins}-{r.losses}-{r.ties}</td>
              <td className="py-1.5 text-right tabular-nums">{pts(r.pointsFor)}</td>
              <td className="py-1.5 text-right tabular-nums">{pts(r.pointsAgainst)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-3 text-xs text-zinc-500">
        Final regular-season gameweeks (GW1–GW{bracket.regularSeasonWeeks || 11}) only. Ordered by win % (a tie is half a win), then points for, then head-to-head.
        The top 6 make the playoffs; #1 and #2 get byes.
      </p>
    </Card>
    <Card title="Playoffs">
      {bracket.seeds.length === 0 ? (
        <p className="text-sm text-zinc-500">Seeds are set when GW{bracket.regularSeasonWeeks || 11} closes: #3 v #6 and #4 v #5 in the quarterfinals, then #1 plays the lowest seed left.</p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-3">
          {bracket.rounds.map((r) => (
            <div key={r.round}>
              <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-zinc-500">{r.label} · GW{r.gameweek}</h3>
              {r.matchups.length === 0 && <p className="text-xs text-zinc-500">{r.round === 'semifinal' ? '#1 and #2 wait here' : 'To be decided'}</p>}
              {r.matchups.map((m) => (
                <Link key={m.id} href={`/matchups/${m.id}`} className="mb-2 block rounded-lg border border-zinc-200 p-2 text-sm hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-800">
                  {[{ id: m.homeTeamId, n: m.homeName, s: m.homeSeed, p: m.homePoints }, { id: m.awayTeamId, n: m.awayName, s: m.awaySeed, p: m.awayPoints }].map((x) => (
                    <div key={x.id} className={`flex justify-between ${m.winnerTeamId === x.id ? 'font-semibold' : m.winnerTeamId ? 'text-zinc-400' : ''}`}>
                      <span><span className="text-xs text-zinc-500">#{x.s}</span> {x.n}</span>
                      <span className="tabular-nums">{m.settledAt ? pts(x.p) : ''}</span>
                    </div>
                  ))}
                </Link>
              ))}
            </div>
          ))}
        </div>
      )}
      <p className="mt-2 text-xs text-zinc-500">A tied playoff matchup goes to the higher regular-season PF, then the higher seed.</p>
    </Card>
    </>
  );
}
