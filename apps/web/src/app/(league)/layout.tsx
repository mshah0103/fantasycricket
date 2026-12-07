import Link from 'next/link';
import { SignOut } from '@/components/sign-out';
import { getViewerLeague } from '@/lib/viewer';

export const dynamic = 'force-dynamic';

export default async function LeagueLayout({ children }: { children: React.ReactNode }) {
  const { overview, myTeam, isCommish } = await getViewerLeague();
  const links = [
    { href: '/', label: 'League' },
    { href: '/team', label: 'My team' },
    { href: '/matchups', label: 'Matchups' },
    { href: '/standings', label: 'Standings' },
    { href: '/moves', label: 'Moves' },
    { href: '/players', label: 'Players' },
    { href: '/rankings', label: 'Rankings' },
    { href: '/draft', label: 'Draft' },
    { href: '/schedule', label: 'Schedule' },
    { href: '/activity', label: 'Activity' },
    ...(isCommish ? [{ href: '/commissioner', label: 'Commish' }, { href: '/health', label: 'Health' }] : []),
  ];
  return (
    <div className="mx-auto max-w-3xl px-4 pb-16">
      <header className="flex items-center justify-between py-4">
        <div>
          <p className="text-xs uppercase tracking-wide text-zinc-500">
            {overview.league.name} · {overview.season?.year}
          </p>
          <p className="font-semibold">{myTeam?.name ?? 'No team yet'}</p>
        </div>
        <div className="flex items-center gap-3">
          <Link href="/account" className="text-sm text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100">Account</Link>
          <SignOut />
        </div>
      </header>
      <nav className="sticky top-0 z-10 -mx-4 mb-4 flex gap-1 overflow-x-auto border-b border-zinc-200 bg-zinc-50/90 px-4 backdrop-blur dark:border-zinc-800 dark:bg-zinc-950/90">
        {links.map((l) => (
          <Link key={l.href} href={l.href} className="shrink-0 px-2.5 py-2 text-sm font-medium text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white">
            {l.label}
          </Link>
        ))}
      </nav>
      <div className="flex flex-col gap-4">{children}</div>
    </div>
  );
}
