import Link from 'next/link';
import { Card } from '@/components/card';
import { Flash } from '@/components/flash';
import { getViewerLeague } from '@/lib/viewer';
import { renameTeamAction } from './actions';

export default async function LeaguePage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const { overview, myTeam, viewer } = await getViewerLeague();
  const flash = await searchParams;
  const roleOf = new Map(overview.members.map((m) => [m.id, m.role]));
  return (
    <>
      <Flash {...flash} />
      {myTeam && (
        <Card title="My team">
          <form action={renameTeamAction} className="flex gap-2">
            <input type="hidden" name="teamId" value={myTeam.id} />
            <input type="hidden" name="back" value="/" />
            <input name="name" defaultValue={myTeam.name} maxLength={40} className="min-w-0 flex-1 rounded-lg border border-zinc-300 px-3 py-2 dark:border-zinc-700 dark:bg-zinc-950" />
            <button className="rounded-lg bg-zinc-900 px-3 py-2 text-sm font-medium text-white dark:bg-white dark:text-zinc-900">Rename</button>
          </form>
          <p className="mt-2 text-sm text-zinc-500">
            Set your lineup on <Link href="/team" className="underline">My team</Link>; live scores are on{' '}
            <Link href="/matchups" className="underline">Matchups</Link>.
          </p>
        </Card>
      )}
      <Card title={`Teams (${overview.teams.length})`}>
        <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
          {overview.teams.map((t) => {
            const role = t.memberId ? roleOf.get(t.memberId) : undefined;
            return (
              <li key={t.id} className="flex items-center justify-between py-2">
                <span className={t.memberId === viewer.actor.memberId ? 'font-semibold' : ''}>{t.name}</span>
                <span className="text-right text-sm text-zinc-500">
                  {t.managerEmail ?? 'Unassigned'}
                  {role === 'commissioner' && ' · Commissioner'}
                  {role === 'co_commissioner' && ' · Co-commissioner'}
                </span>
              </li>
            );
          })}
        </ul>
      </Card>
    </>
  );
}
