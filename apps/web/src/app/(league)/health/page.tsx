import { redirect } from 'next/navigation';
import { healthView } from '@fc/league';
import { nextDailyRunTime } from '@fc/rules';
import { AutoRefresh } from '@/components/auto-refresh';
import { Card } from '@/components/card';
import { Flash } from '@/components/flash';
import { LocalTime } from '@/components/local-time';
import { db } from '@/lib/db';
import { getViewerLeague } from '@/lib/viewer';
import { fixtureVoidAction, repullAction } from '../actions';

const iso = (s: string) => new Date(s).toISOString();
const subtle = 'rounded border border-zinc-300 px-2 py-0.5 text-xs dark:border-zinc-700';

export default async function HealthPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const { overview, isCommish } = await getViewerLeague();
  if (!isCommish) redirect('/');
  if (!overview.season) return <Card title="Health"><p className="text-sm text-zinc-500">No season yet.</p></Card>;
  const h = await healthView(db, overview.season.id);
  const daily = h.jobs.get('daily');
  const cycle = h.jobs.get('cycle');
  const stale = !cycle?.lastOkAt || Date.now() - new Date(cycle.lastOkAt).getTime() > 5 * 60_000;
  const flagged = h.fixtures.filter((f) => f.flags.length > 0);
  return (
    <>
      <AutoRefresh />
      <Flash {...(await searchParams)} />
      <Card title="Worker">
        <ul className="text-sm">
          <li className={stale ? 'text-red-700 dark:text-red-300' : ''}>
            Last cycle: {cycle?.lastOkAt ? <LocalTime iso={iso(cycle.lastOkAt)} /> : 'never'}
            {stale && ' · the worker looks stopped (docker compose logs worker)'}
          </li>
          <li className={daily?.lastError ? 'text-red-700 dark:text-red-300' : ''}>
            Last daily run: {daily?.lastOkAt ? <LocalTime iso={iso(daily.lastOkAt)} /> : 'never'}
            {daily?.lastError && ` · last attempt failed: ${daily.lastError}`}
          </li>
          <li className="text-zinc-500">Next daily run: <LocalTime iso={nextDailyRunTime(new Date()).toISOString()} /></li>
        </ul>
        {daily?.detail && Object.keys(daily.detail).length > 0 && (
          <pre className="mt-2 overflow-x-auto rounded bg-zinc-100 p-2 text-xs dark:bg-zinc-800">{JSON.stringify(daily.detail, null, 1)}</pre>
        )}
      </Card>

      <Card title={`Data flags (${flagged.reduce((n, f) => n + f.flags.length, 0)})`}>
        {flagged.length === 0 && <p className="text-sm text-zinc-500">No open flags.</p>}
        {flagged.map((f) => (
          <div key={f.id} className={`mb-2 rounded-lg p-2 text-sm ${f.gameweek?.state === 'awaiting_close' ? 'bg-amber-50 dark:bg-amber-950' : ''}`}>
            <p className="font-medium">
              {f.round ?? f.sportmonksId} (GW{f.gameweek?.number})
              {f.gameweek?.state === 'awaiting_close' && ' · closes at the next 03:00 ET run: fix these first'}
            </p>
            <ul className="list-disc pl-5 text-xs text-zinc-600 dark:text-zinc-400">
              {(f.flags as { code?: string; detail?: string }[]).map((x, i) => <li key={i}>{x.code}: {x.detail}</li>)}
            </ul>
          </div>
        ))}
        <p className="text-xs text-zinc-500">Fix a flag with a stat correction on the player&apos;s page (e.g. credit a run-out).</p>
      </Card>

      <Card title="Fixtures">
        <ul className="divide-y divide-zinc-100 text-sm dark:divide-zinc-800">
          {h.fixtures.map((f) => (
            <li key={f.id} className="flex flex-wrap items-center gap-2 py-1.5">
              <span className="min-w-0 flex-1">
                {f.round ?? f.sportmonksId} <span className="text-zinc-500">GW{f.gameweek?.number} · {f.voided ? 'postponed (scores nothing)' : f.status}</span>
                <span className="block text-xs text-zinc-500">
                  <LocalTime iso={iso(f.startingAt)} />
                  {f.lastPollOkAt && <> · polled <LocalTime iso={iso(f.lastPollOkAt)} /></>}
                  {f.repullRequestedAt && ' · re-pull queued'}
                </span>
                {f.lastPollError && <span className="block text-xs text-red-700 dark:text-red-300">{f.lastPollError}</span>}
              </span>
              <form action={repullAction}>
                <input type="hidden" name="fixtureId" value={f.id} />
                <button className={subtle}>Re-pull</button>
              </form>
              <form action={fixtureVoidAction}>
                <input type="hidden" name="fixtureId" value={f.id} />
                <input type="hidden" name="voided" value={f.voided ? '0' : '1'} />
                <button className={subtle}>{f.voided ? 'Unmark postponed' : 'Mark postponed'}</button>
              </form>
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}
