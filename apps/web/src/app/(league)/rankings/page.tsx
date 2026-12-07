import Link from 'next/link';
import { historyYears, PPM_MIN_MATCHES, seasonRankings, franchiseNames, seasonOwners } from '@fc/league';
import { Card } from '@/components/card';
import { db } from '@/lib/db';
import { POSITIONS, pts } from '@/lib/format';
import { getViewerLeague } from '@/lib/viewer';

type Search = { pos?: string; year?: string; sort?: string };

export default async function RankingsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const { overview } = await getViewerLeague();
  const sp = await searchParams;
  const years = await historyYears(db);
  const current = overview.season?.year;
  const year = Number(sp.year) || (current && years.includes(current) ? current : years[0]);
  const pos = POSITIONS.includes(sp.pos as never) ? sp.pos! : 'BAT';
  const byPpm = sp.sort === 'ppm';
  const teams = await franchiseNames(db);
  const owners = overview.season ? await seasonOwners(db, overview.season.id) : new Map();
  const rows = year ? (await seasonRankings(db, year)).filter((r) => (pos === 'all' ? true : r.position === pos)) : [];
  const ranked = rows
    .filter((r) => (byPpm ? r.ppmRank !== null : true))
    .sort((a, b) => (byPpm ? (a.ppmRank ?? 1e9) - (b.ppmRank ?? 1e9) : (a.rank ?? 1e9) - (b.rank ?? 1e9) || b.total - a.total));
  const link = (patch: Partial<Search>) => `/rankings?${new URLSearchParams({ pos, year: String(year ?? ''), sort: sp.sort ?? 'total', ...patch } as Record<string, string>)}`;

  return (
    <Card title={`Rankings · ${year ?? '–'}`}>
      <div className="mb-3 flex flex-wrap gap-1 text-sm">
        {[...POSITIONS, 'all'].map((p) => (
          <Link key={p} href={link({ pos: p })} className={`rounded-full px-3 py-1 ${pos === p ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-900' : 'bg-zinc-100 dark:bg-zinc-800'}`}>
            {p === 'all' ? 'All' : p}
          </Link>
        ))}
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-2 text-sm text-zinc-500">
        Season:
        {years.slice(0, 8).map((y) => (
          <Link key={y} href={link({ year: String(y) })} className={y === year ? 'font-semibold text-zinc-900 dark:text-white' : ''}>{y}</Link>
        ))}
        {years.length > 8 && (
          <form action="/rankings" className="inline">
            <input type="hidden" name="pos" value={pos} />
            <select name="year" defaultValue={year} className="rounded border bg-transparent px-1">
              {years.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
            <button className="ml-1 underline">Go</button>
          </form>
        )}
        <span className="ml-auto">
          Sort: <Link href={link({ sort: 'total' })} className={!byPpm ? 'font-semibold text-zinc-900 dark:text-white' : ''}>Total</Link>{' · '}
          <Link href={link({ sort: 'ppm' })} className={byPpm ? 'font-semibold text-zinc-900 dark:text-white' : ''}>Per match ({PPM_MIN_MATCHES}+)</Link>
        </span>
      </div>
      {pos === 'all' && <p className="mb-2 text-xs text-zinc-500">Ranks are within each position. Unclassified players have no rank.</p>}
      <table className="w-full text-sm">
        <thead className="text-left text-xs text-zinc-500">
          <tr><th className="py-1">#</th><th>Player</th><th>IPL</th><th>Owner</th><th className="text-right">M</th><th className="text-right">Pts</th><th className="text-right">Per</th></tr>
        </thead>
        <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
          {ranked.map((r) => (
            <tr key={r.playerId}>
              <td className="py-1.5 tabular-nums text-zinc-500">{(byPpm ? r.ppmRank : r.rank) ?? '–'}</td>
              <td><Link href={`/players/${r.playerId}`} className="font-medium hover:underline">{r.name}</Link>{pos === 'all' && <span className="text-xs text-zinc-500"> {r.position ?? 'Unclassified'}</span>}</td>
              <td className="text-zinc-500">{r.teamSmId ? (teams.get(r.teamSmId)?.code ?? '') : ''}</td>
              <td className="text-zinc-500">{owners.get(r.playerId)?.name ?? 'Free agent'}</td>
              <td className="text-right tabular-nums">{r.matches}</td>
              <td className="text-right tabular-nums font-semibold">{pts(r.total)}</td>
              <td className="text-right tabular-nums">{pts(r.ppm)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {ranked.length === 0 && <p className="text-sm text-zinc-500">No scored matches for this season and position.</p>}
    </Card>
  );
}
