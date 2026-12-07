import Link from 'next/link';
import { gameweekScoreboard } from '@fc/league';
import { AutoRefresh } from '@/components/auto-refresh';
import { WinBar } from '@/components/win-bar';
import { Card } from '@/components/card';
import { GameweekTabs } from '@/components/gameweek-tabs';
import { db } from '@/lib/db';
import { pts } from '@/lib/format';
import { pickGameweek } from '@/lib/gameweek';
import { getViewerLeague } from '@/lib/viewer';

const STATE: Record<string, string> = { upcoming: 'Upcoming', live: 'Live', awaiting_close: 'Finished · closes at the next 03:00 ET run', final: 'Final' };

export default async function MatchupsPage({ searchParams }: { searchParams: Promise<{ gw?: string }> }) {
  const { overview, myTeam } = await getViewerLeague();
  if (!overview.season) return <Card title="Matchups"><p className="text-sm text-zinc-500">No season yet.</p></Card>;
  const { gameweeks, selected } = await pickGameweek(overview.season.id, (await searchParams).gw);
  if (!selected) return <Card title="Matchups"><p className="text-sm text-zinc-500">Gameweeks haven't been built yet.</p></Card>;
  if (!overview.season.schedulePublishedAt) return <Card title="Matchups"><p className="text-sm text-zinc-500">The schedule hasn't been published yet.</p></Card>;
  const board = await gameweekScoreboard(db, overview.season.id, selected.number);
  return (
    <>
      {selected.state === 'live' && <AutoRefresh />}
      <GameweekTabs gameweeks={gameweeks} current={selected.number} href={(n) => `/matchups?gw=${n}`} />
      <Card title={`GW${selected.number}`} action={<span className="text-xs text-zinc-500">{STATE[selected.state]}</span>}>
        {board.matchups.length === 0 ? (
          <p className="text-sm text-zinc-500">No matchups this gameweek.</p>
        ) : (
          <ul className="grid gap-2 sm:grid-cols-2">
            {board.matchups.map((m) => {
              const mine = myTeam && (m.homeTeamId === myTeam.id || m.awayTeamId === myTeam.id);
              return (
                <li key={m.id}>
                  {m.round && <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-zinc-500">{m.round}</p>}
                  <Link href={`/matchups/${m.id}`} className={`block rounded-lg border p-3 hover:bg-zinc-50 dark:hover:bg-zinc-800 ${mine ? 'border-zinc-900 dark:border-white' : 'border-zinc-200 dark:border-zinc-800'}`}>
                    <div className="flex justify-between gap-2 text-sm">
                      <span className={m.homePoints > m.awayPoints && m.settled ? 'font-semibold' : ''}>{m.homeName}</span>
                      <span className="font-semibold tabular-nums">{pts(m.homePoints)}</span>
                    </div>
                    <div className="flex justify-between gap-2 text-sm">
                      <span className={m.awayPoints > m.homePoints && m.settled ? 'font-semibold' : ''}>{m.awayName}</span>
                      <span className="font-semibold tabular-nums">{pts(m.awayPoints)}</span>
                    </div>
                    {!m.settled && <WinBar home={m.homeWinProb} />}
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </>
  );
}
