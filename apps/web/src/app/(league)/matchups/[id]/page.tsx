import Link from 'next/link';
import { notFound } from 'next/navigation';
import { matchupDetail, playoffRoundLabel, type LineupView } from '@fc/league';
import { AutoRefresh } from '@/components/auto-refresh';
import { Avatar } from '@/components/avatar';
import { Card } from '@/components/card';
import { db } from '@/lib/db';
import { pts } from '@/lib/format';
import { getViewerLeague } from '@/lib/viewer';
import { WinBar } from '@/components/win-bar';

type Entry = LineupView['entries'][number];

function Side({ name, teamId, lineup, projections, gw }: { name: string; teamId: number; lineup: LineupView | null; projections: Map<number, number>; gw: number }) {
  const entries = lineup?.entries ?? [];
  const starters = entries.filter((e) => e.slot !== 'BENCH');
  const bench = entries.filter((e) => e.slot === 'BENCH');
  const scoring = starters.filter((e) => !e.forcedLock);
  const total = scoring.reduce((s, e) => s + e.points, 0);
  const proj = total + scoring.reduce((s, e) => s + (projections.get(e.playerId) ?? 0), 0);
  const row = (e: Entry, dim = false) => (
    <li key={e.playerId} className={`flex items-center gap-2 py-1.5 ${dim ? 'opacity-60' : ''}`}>
      <span className="w-9 shrink-0 text-xs font-semibold text-zinc-500">{e.slot === 'BENCH' ? 'BN' : e.slot}</span>
      <Avatar src={e.imageUrl} size={24} />
      <Link href={`/players/${e.playerId}`} className="min-w-0 flex-1 truncate text-sm hover:underline">{e.name}</Link>
      <span className="text-right text-sm tabular-nums">
        {pts(e.points)}
        {!dim && !e.forcedLock && (projections.get(e.playerId) ?? 0) > 0 && <span className="block text-xs text-zinc-500">+{pts(projections.get(e.playerId))}</span>}
      </span>
    </li>
  );
  return (
    <Card title={name} action={<Link href={`/team?team=${teamId}&gw=${gw}`} className="text-xs text-zinc-500 hover:underline">Lineup</Link>}>
      <p className="mb-2 text-2xl font-semibold tabular-nums">
        {pts(total)} <span className="text-sm font-normal text-zinc-500">proj {pts(proj)}</span>
      </p>
      <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">{starters.map((e) => row(e))}</ul>
      {bench.length > 0 && (
        <details className="mt-2">
          <summary className="cursor-pointer text-xs text-zinc-500">Bench</summary>
          <ul>{bench.map((e) => row(e, true))}</ul>
        </details>
      )}
    </Card>
  );
}

export default async function MatchupPage({ params }: { params: Promise<{ id: string }> }) {
  const { overview } = await getViewerLeague();
  const d = await matchupDetail(db, Number((await params).id));
  if (!d || d.matchup.seasonId !== overview.season?.id || !overview.season.schedulePublishedAt) notFound();
  const gw = d.matchup.gameweekNumber;
  const settled = d.matchup.settledAt !== null;
  return (
    <>
      {d.gameweek?.state === 'live' && <AutoRefresh />}
      <Card title={`GW${gw}${d.matchup.round ? ` ${playoffRoundLabel(d.matchup.round)}` : ''}: ${d.homeName} vs ${d.awayName}`} action={<Link href={`/matchups?gw=${gw}`} className="text-xs text-zinc-500 hover:underline">All matchups</Link>}>
        {settled ? (
          <p className="text-sm">
            Final: {pts(d.matchup.homePoints)} – {pts(d.matchup.awayPoints)}
            {d.matchup.homePoints === d.matchup.awayPoints && (d.matchup.round ? ' (tie: decided on regular-season PF, then seed)' : ' (tie)')}
            {d.matchup.winnerTeamId && ` · ${d.matchup.winnerTeamId === d.matchup.homeTeamId ? d.homeName : d.awayName} advance`}
          </p>
        ) : (
          <>
            <p className="text-xs text-zinc-500">Win probability (10,000 simulations; advisory only)</p>
            <WinBar home={d.matchup.homeWinProb} />
            {d.matchup.homeWinProb === null && <p className="text-sm text-zinc-500">Calculated once lineups are set.</p>}
          </>
        )}
      </Card>
      <div className="grid gap-4 sm:grid-cols-2">
        <Side name={d.homeName} teamId={d.matchup.homeTeamId} lineup={d.home} projections={d.projections} gw={gw} />
        <Side name={d.awayName} teamId={d.matchup.awayTeamId} lineup={d.away} projections={d.projections} gw={gw} />
      </div>
    </>
  );
}
