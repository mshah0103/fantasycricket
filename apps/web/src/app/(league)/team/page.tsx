import Link from 'next/link';
import { franchiseNames, gameweekProjections, getLineup, type LineupView } from '@fc/league';
import { eligible, SLOT_COUNTS, type Slot } from '@fc/rules';
import { AutoRefresh } from '@/components/auto-refresh';
import { Avatar } from '@/components/avatar';
import { Card } from '@/components/card';
import { Flash } from '@/components/flash';
import { GameweekTabs } from '@/components/gameweek-tabs';
import { LocalTime } from '@/components/local-time';
import { MoveSelect } from '@/components/move-select';
import { db } from '@/lib/db';
import { pts } from '@/lib/format';
import { pickGameweek } from '@/lib/gameweek';
import { getViewerLeague } from '@/lib/viewer';
import { moveLineupAction } from '../actions';

type Entry = LineupView['entries'][number];
const SLOTS: Slot[] = ['WK', 'BAT', 'ALL', 'BWL', 'FLEX', 'BENCH'];
const iso = (s: string) => new Date(s).toISOString();

/** Where a player could move: every slot he's eligible for whose occupant (if any) is unlocked and could swap back. */
function targets(e: Entry, all: Entry[]) {
  const out: { value: string; label: string }[] = [];
  for (const slot of SLOTS) {
    if (!eligible(slot, e.position)) continue;
    for (let i = 0; i < SLOT_COUNTS[slot]; i++) {
      if (slot === e.slot && i === e.index) continue;
      const other = all.find((x) => x.slot === slot && x.index === i);
      if (other && (other.locked || !eligible(e.slot, other.position))) continue;
      out.push({ value: `${slot}:${i}`, label: `${slot === 'BENCH' ? 'Bench' : slot}${SLOT_COUNTS[slot] > 1 ? ` ${i + 1}` : ''}${other ? ` ⇄ ${other.name}` : ''}` });
    }
  }
  return out;
}

export default async function TeamPage({ searchParams }: { searchParams: Promise<{ gw?: string; team?: string; ok?: string; error?: string }> }) {
  const { overview, myTeam, isCommish } = await getViewerLeague();
  const sp = await searchParams;
  if (!overview.season) return <Card title="Team"><p className="text-sm text-zinc-500">No season yet.</p></Card>;
  const teamId = Number(sp.team) || myTeam?.id;
  const t = overview.teams.find((x) => x.id === teamId);
  if (!t) return <Card title="Team"><p className="text-sm text-zinc-500">You don't have a team yet.</p></Card>;
  const { gameweeks, selected } = await pickGameweek(overview.season.id, sp.gw);
  if (!selected) return <Card title={t.name}><p className="text-sm text-zinc-500">Gameweeks haven't been built yet.</p></Card>;
  const [lineup, projections, franchises] = await Promise.all([
    getLineup(db, t.id, selected.id),
    gameweekProjections(db, selected.id),
    franchiseNames(db),
  ]);
  const canEdit = lineup.editable && (t.id === myTeam?.id || isCommish);
  const starters = lineup.entries.filter((e) => e.slot !== 'BENCH');
  const bench = lineup.entries.filter((e) => e.slot === 'BENCH');
  const scoring = starters.filter((e) => !e.forcedLock);
  const total = scoring.reduce((s, e) => s + e.points, 0);
  const projected = total + scoring.reduce((s, e) => s + (projections.get(e.playerId) ?? 0), 0);
  const code = (fr: string | null) => (fr ? (franchises.get(fr)?.code ?? franchises.get(fr)?.name ?? fr) : '—');

  const row = (e: Entry) => {
    const proj = projections.get(e.playerId) ?? 0;
    const opts = canEdit && !e.locked ? targets(e, lineup.entries) : [];
    return (
      <li key={e.playerId} className="flex flex-wrap items-center gap-3 py-2">
        <span className="w-12 shrink-0 text-xs font-semibold text-zinc-500">{e.slot === 'BENCH' ? 'BN' : e.slot}</span>
        <Avatar src={e.imageUrl} size={32} />
        <div className="min-w-0 flex-1">
          <Link href={`/players/${e.playerId}`} className="font-medium hover:underline">{e.name}</Link>
          <p className="text-xs text-zinc-500">
            {e.position ?? '?'} · {code(e.franchiseSmId)}
            {!e.inSquad && ' · not in squad'}
            {e.fixtures.length === 0 && ' · no fixture this GW'}
            {e.fixtures.map((f) => (
              <span key={f.fixtureId}>
                {' · '}v {code(f.opponentSmId)} <LocalTime iso={iso(f.startingAt)} />
                {f.status === 'Postp.' && ' (postponed)'}
                {f.xi === 'playing' && <span className="ml-1 rounded bg-emerald-100 px-1 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-200">XI</span>}
                {f.xi === 'substitute' && <span className="ml-1 rounded bg-amber-100 px-1 text-amber-800 dark:bg-amber-900 dark:text-amber-200">Sub</span>}
                {f.xi === 'out' && <span className="ml-1 rounded bg-red-100 px-1 text-red-800 dark:bg-red-900 dark:text-red-200">Not in XI</span>}
              </span>
            ))}
          </p>
        </div>
        <div className="w-20 text-right">
          <p className="font-semibold tabular-nums">{pts(e.points)}</p>
          <p className="text-xs text-zinc-500 tabular-nums">{e.locked ? (e.forcedLock ? 'locked · 0' : '🔒') : `proj ${pts(proj)}`}</p>
        </div>
        {opts.length > 0 && (
          <form action={moveLineupAction} className="w-full pl-14">
            <input type="hidden" name="teamId" value={t.id} />
            <input type="hidden" name="gameweekId" value={selected.id} />
            <input type="hidden" name="gameweek" value={selected.number} />
            <input type="hidden" name="playerId" value={e.playerId} />
            <MoveSelect name={e.name.split(' ').at(-1) ?? e.name} label={`Move ${e.name}`} options={opts} />
          </form>
        )}
      </li>
    );
  };

  return (
    <>
      {selected.state === 'live' && <AutoRefresh />}
      <Flash ok={sp.ok} error={sp.error} />
      <GameweekTabs gameweeks={gameweeks} current={selected.number} href={(n) => `/team?team=${t.id}&gw=${n}`} />
      <Card
        title={`${t.name} · GW${selected.number}`}
        action={
          <span className="text-right text-sm">
            <span className="font-semibold tabular-nums">{pts(total)}</span>
            {selected.state !== 'final' && <span className="text-zinc-500"> · proj {pts(projected)}</span>}
          </span>
        }
      >
        {lineup.entries.length === 0 ? (
          <p className="text-sm text-zinc-500">{lineup.editable ? 'No players yet: rosters arrive with the auction draft.' : 'No lineup was set for this gameweek.'}</p>
        ) : (
          <>
            {!lineup.editable && selected.state !== 'final' && <p className="mb-2 text-xs text-zinc-500">This lineup opens once GW{selected.number - 1} goes live; until then it's a copy of the one before.</p>}
            <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">{starters.map(row)}</ul>
            <h3 className="mt-4 mb-1 text-xs font-semibold uppercase tracking-wide text-zinc-500">Bench</h3>
            <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">{bench.map(row)}</ul>
            <p className="mt-3 text-xs text-zinc-500">
              A player locks at his franchise&apos;s first fixture of the gameweek and stays in his slot until it closes. Bench players score nothing.
            </p>
          </>
        )}
      </Card>
      <Card title="Other teams">
        <div className="flex flex-wrap gap-2 text-sm">
          {overview.teams.filter((x) => x.id !== t.id).map((x) => (
            <Link key={x.id} href={`/team?team=${x.id}&gw=${selected.number}`} className="rounded-full bg-zinc-100 px-3 py-1 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700">{x.name}</Link>
          ))}
        </div>
      </Card>
    </>
  );
}
