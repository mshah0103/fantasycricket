import Link from 'next/link';
import { listSeasonPool, playerAvailability } from '@fc/league';
import { Avatar } from '@/components/avatar';
import { Card } from '@/components/card';
import { db } from '@/lib/db';
import { POSITIONS, pts } from '@/lib/format';
import { getViewerLeague } from '@/lib/viewer';

type Search = { pos?: string; q?: string; sort?: string; all?: string; avail?: string };

export default async function PlayersPage({ searchParams }: { searchParams: Promise<Search> }) {
  const { overview } = await getViewerLeague();
  const sp = await searchParams;
  if (!overview.season) return null;
  const year = overview.season.year;
  let pool = await listSeasonPool(db, overview.season.id);
  const avail = await playerAvailability(db, overview.season.id);
  if (sp.all !== '1') pool = pool.filter((p) => p.active);
  if (sp.avail === '1') pool = pool.filter((p) => ['free_agent', 'waivers'].includes(avail.get(p.playerId)?.kind ?? ''));
  if (sp.pos && POSITIONS.includes(sp.pos as never)) pool = pool.filter((p) => p.position === sp.pos);
  if (sp.q) pool = pool.filter((p) => p.name.toLowerCase().includes(sp.q!.toLowerCase()));
  const sort = sp.sort ?? 'proj';
  pool.sort((a, b) =>
    sort === 'last'
      ? (b.lastSeason?.total ?? -1e9) - (a.lastSeason?.total ?? -1e9)
      : sort === 'name'
        ? a.name.localeCompare(b.name)
        : (b.projection?.restOfSeason ?? -1e9) - (a.projection?.restOfSeason ?? -1e9),
  );
  const link = (patch: Partial<Search>) => `/players?${new URLSearchParams({ ...sp, ...patch } as Record<string, string>)}`;

  return (
    <Card title={`Player pool · ${year}`}>
      <form className="mb-3 flex gap-2">
        <input name="q" defaultValue={sp.q} placeholder="Search players" className="min-w-0 flex-1 rounded-lg border border-zinc-300 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950" />
        {sp.pos && <input type="hidden" name="pos" value={sp.pos} />}
        <button className="rounded-lg border border-zinc-300 px-3 py-2 text-sm dark:border-zinc-700">Search</button>
      </form>
      <div className="mb-3 flex flex-wrap gap-1 text-sm">
        {['', ...POSITIONS].map((p) => (
          <Link key={p} href={link({ pos: p })} className={`rounded-full px-3 py-1 ${((sp.pos ?? '') === p) ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-900' : 'bg-zinc-100 dark:bg-zinc-800'}`}>
            {p || 'All'}
          </Link>
        ))}
        <Link href={link({ avail: sp.avail === '1' ? '' : '1' })} className={`rounded-full px-3 py-1 ${sp.avail === '1' ? 'bg-emerald-600 text-white' : 'bg-zinc-100 dark:bg-zinc-800'}`}>
          Available
        </Link>
        <span className="ml-auto flex gap-2 text-zinc-500">
          Sort:
          <Link href={link({ sort: 'proj' })} className={sort === 'proj' ? 'font-semibold text-zinc-900 dark:text-white' : ''}>Proj</Link>
          <Link href={link({ sort: 'last' })} className={sort === 'last' ? 'font-semibold text-zinc-900 dark:text-white' : ''}>{year - 1}</Link>
          <Link href={link({ sort: 'name' })} className={sort === 'name' ? 'font-semibold text-zinc-900 dark:text-white' : ''}>Name</Link>
        </span>
      </div>
      {pool.length === 0 && <p className="text-sm text-zinc-500">No players yet. The pool fills from the IPL {year} squads (<code>pnpm league:sync-squads --year {year}</code>).</p>}
      <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
        {pool.map((p) => (
          <li key={p.playerId}>
            <Link href={`/players/${p.playerId}`} className="flex items-center gap-3 py-2">
              <Avatar src={p.imageUrl} />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{p.name}</span>
                <span className="block text-xs text-zinc-500">
                  {p.position ?? 'No position'} · {p.franchise?.code ?? p.franchise?.name ?? '–'}
                  {!p.inSquad && ' · not in squad'}
                  {!p.active && ' · inactive'}
                  {p.lastSeason?.rank ? ` · ${year - 1}: ${p.position} #${p.lastSeason.rank}` : ''}
                  {` · ${p.owner?.name ?? (avail.get(p.playerId)?.kind === 'waivers' ? 'Waivers' : avail.get(p.playerId)?.kind === 'free_agent' ? 'Free agent' : 'Unowned')}`}
                </span>
              </span>
              <span className="text-right text-sm">
                <span className="block font-semibold tabular-nums">{pts(p.projection?.restOfSeason, 0)}</span>
                <span className="block text-xs text-zinc-500 tabular-nums">{year - 1}: {pts(p.lastSeason?.total, 0)}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-xs text-zinc-500">Projection = rest-of-season fantasy points (advisory only).</p>
    </Card>
  );
}
