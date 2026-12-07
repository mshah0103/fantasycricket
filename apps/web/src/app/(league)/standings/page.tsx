import { seasonStandings } from '@fc/league';
import { Card } from '@/components/card';
import { db } from '@/lib/db';
import { pts } from '@/lib/format';
import { getViewerLeague } from '@/lib/viewer';

export default async function StandingsPage() {
  const { overview, myTeam } = await getViewerLeague();
  if (!overview.season) return <Card title="Standings"><p className="text-sm text-zinc-500">No season yet.</p></Card>;
  const rows = await seasonStandings(db, overview.season.id);
  return (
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
            <tr key={r.teamId} className={r.teamId === myTeam?.id ? 'font-semibold' : ''}>
              <td className="py-1.5 pr-2 tabular-nums">{r.rank}</td>
              <td className="py-1.5">{r.name}</td>
              <td className="py-1.5 text-right tabular-nums">{r.wins}-{r.losses}-{r.ties}</td>
              <td className="py-1.5 text-right tabular-nums">{pts(r.pointsFor)}</td>
              <td className="py-1.5 text-right tabular-nums">{pts(r.pointsAgainst)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-3 text-xs text-zinc-500">Final gameweeks only. Ordered by win % (a tie is half a win), then points for, then head-to-head.</p>
    </Card>
  );
}
