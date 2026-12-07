import { getSeasonSchedule } from '@fc/league';
import { Card } from '@/components/card';
import { LocalTime } from '@/components/local-time';
import { db } from '@/lib/db';
import { getViewerLeague } from '@/lib/viewer';

const iso = (s: string) => new Date(s).toISOString();

export default async function SchedulePage() {
  const { overview, isCommish, myTeam } = await getViewerLeague();
  if (!overview.season) return <Card title="Schedule"><p className="text-sm text-zinc-500">No season yet.</p></Card>;
  const { weeks, unassignedFixtures } = await getSeasonSchedule(db, overview.season.id);
  const published = Boolean(overview.season.schedulePublishedAt);
  const showMatchups = published || isCommish;
  const lastRegular = Math.max(0, ...weeks.filter((w) => w.matchups.length > 0).map((w) => w.number));
  return (
    <>
      {!published && (
        <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
          {isCommish && weeks.some((w) => w.matchups.length > 0)
            ? 'Draft schedule: only you can see the matchups until you publish it.'
            : 'The matchup schedule has not been published yet.'}
        </p>
      )}
      {weeks.length === 0 && <Card title="Schedule"><p className="text-sm text-zinc-500">Fixtures haven't been imported yet.</p></Card>}
      {weeks.map((w) => (
        <Card
          key={w.number}
          title={`GW${w.number}`}
          action={
            w.gameweek && (
              <span className="text-xs text-zinc-500">
                <LocalTime iso={iso(w.gameweek.windowStart)} /> → <LocalTime iso={iso(w.gameweek.windowEnd)} />
              </span>
            )
          }
        >
          {showMatchups && w.matchups.length > 0 && (
            <ul className="mb-3 grid gap-1 sm:grid-cols-2">
              {w.matchups.map((m) => {
                const mine = myTeam && (m.homeTeamId === myTeam.id || m.awayTeamId === myTeam.id);
                return (
                  <li key={m.id} className={`rounded-lg px-3 py-1.5 text-sm ${mine ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-900' : 'bg-zinc-100 dark:bg-zinc-800'}`}>
                    {m.homeTeamName} <span className="opacity-60">vs</span> {m.awayTeamName}
                  </li>
                );
              })}
            </ul>
          )}
          {showMatchups && lastRegular > 0 && w.number > lastRegular && (
            <p className="mb-2 text-xs text-zinc-500">Playoffs: matchups are set from the standings after GW{lastRegular}.</p>
          )}
          <ul className="text-sm text-zinc-600 dark:text-zinc-400">
            {w.fixtures.map((f) => (
              <li key={f.id} className="flex justify-between gap-2 py-0.5">
                <span>{f.round ?? `Fixture ${f.sportmonksId}`}{f.gameweekOverridden && ' · moved by commissioner'}</span>
                <LocalTime iso={iso(f.startingAt)} />
              </li>
            ))}
          </ul>
        </Card>
      ))}
      {unassignedFixtures.length > 0 && (
        <Card title="Not in a gameweek">
          <ul className="text-sm text-zinc-600 dark:text-zinc-400">
            {unassignedFixtures.map((f) => (
              <li key={f.id} className="flex justify-between gap-2 py-0.5">
                <span>{f.round ?? `Fixture ${f.sportmonksId}`}</span>
                <LocalTime iso={iso(f.startingAt)} />
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}
