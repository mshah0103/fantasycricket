import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getPlayerPage, playerAvailability } from '@fc/league';
import { Avatar } from '@/components/avatar';
import { Card } from '@/components/card';
import { LocalTime } from '@/components/local-time';
import { db } from '@/lib/db';
import { overs, pts } from '@/lib/format';
import { getViewerLeague } from '@/lib/viewer';
import { PlayerAdmin } from './player-admin';
import { RosterMove } from './roster-move';
import { Flash } from '@/components/flash';

const LABELS: Record<string, string> = {
  bat_runs: 'Runs', bat_fours: 'Fours', bat_sixes: 'Sixes', bat_duck: 'Duck', bat_milestone: 'Batting milestone',
  bat_strike_rate: 'Strike rate', bowl_wickets: 'Wickets', bowl_milestone: 'Bowling milestone', bowl_dots: 'Dots',
  bowl_maidens: 'Maidens', bowl_wides: 'Wides', bowl_noballs: 'No-balls', bowl_economy: 'Economy',
  field_catches: 'Catches', field_stumpings: 'Stumpings', field_runouts: 'Run-outs',
};

export default async function PlayerPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ season?: string; view?: string; ok?: string; error?: string }> }) {
  const { overview, isCommish, myTeam } = await getViewerLeague();
  const { id } = await params;
  const sp = await searchParams;
  const page = await getPlayerPage(db, Number(id), overview.season?.id ?? null);
  if (!page) notFound();
  const { player: p } = page;
  const view = sp.view === 'history' ? 'history' : 'log';
  const seasons = [...new Set(page.gameLog.map((g) => g.year))];
  const season = sp.season === 'all' ? null : Number(sp.season) || seasons[0] || null;
  const log = season ? page.gameLog.filter((g) => g.year === season) : page.gameLog;
  const tab = (v: string, label: string) => (
    <Link href={`/players/${p.id}?view=${v}`} className={`rounded-full px-3 py-1 text-sm ${view === v ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-900' : 'bg-zinc-100 dark:bg-zinc-800'}`}>{label}</Link>
  );

  const availability = overview.season ? (await playerAvailability(db, overview.season.id, new Date(), [p.id])).get(p.id) : undefined;
  const teamNames = new Map(overview.teams.map((t) => [t.id, t.name]));
  return (
    <>
      {!isCommish && <Flash ok={sp.ok} error={sp.error} />}
      <section className="flex items-center gap-4">
        <Avatar src={p.imageUrl} size={64} />
        <div className="min-w-0">
          <h1 className="text-xl font-semibold">{p.name}</h1>
          <p className="text-sm text-zinc-500">
            {p.position ?? 'No position'}
            {page.headerRank && ` #${page.headerRank}${page.headerRankYear !== overview.season?.year ? ` (${page.headerRankYear})` : ''}`}
            {' · '}{page.franchise?.name ?? 'No franchise'}
            {page.pool && !page.pool.inSquad && ' · not in squad'}
            {page.pool && !page.pool.active && ' · inactive'}
          </p>
          {page.projection && (
            <p className="text-sm">
              Projection: <b>{pts(page.projection.perMatch)}</b> a match
              {page.projection.range && <span className="text-zinc-500"> (typical {pts(page.projection.range.low, 0)}–{pts(page.projection.range.high, 0)})</span>}
              {' · '}<b>{pts(page.projection.restOfSeason, 0)}</b> rest of season
              <span className="text-zinc-500"> · plays {Math.round(page.projection.chance * 100)}%</span>
            </p>
          )}
        </div>
      </section>

      <div className="flex gap-2">{tab('log', 'Game log')}{tab('history', 'History')}</div>

      {view === 'log' ? (
        <Card
          title="Game log"
          action={
            <span className="flex flex-wrap gap-2 text-sm text-zinc-500">
              {seasons.slice(0, 6).map((y) => (
                <Link key={y} href={`/players/${p.id}?season=${y}`} className={season === y ? 'font-semibold text-zinc-900 dark:text-white' : ''}>{y}</Link>
              ))}
              <Link href={`/players/${p.id}?season=all`} className={season === null ? 'font-semibold text-zinc-900 dark:text-white' : ''}>All</Link>
            </span>
          }
        >
          {log.length === 0 && <p className="text-sm text-zinc-500">No IPL matches.</p>}
          <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
            {log.map((g) => (
              <li key={g.id}>
                <details>
                  <summary className="flex cursor-pointer list-none items-center gap-3 py-2">
                    <span className="w-20 shrink-0 text-xs text-zinc-500">
                      <LocalTime iso={new Date(g.startingAt).toISOString()} withDate />
                    </span>
                    <span className="min-w-0 flex-1 text-sm">
                      <span className="block">vs {g.opponent?.code ?? g.opponent?.name ?? '?'} <span className="text-xs text-zinc-500">{g.round}</span></span>
                      <span className="block text-xs text-zinc-500">
                        {[
                          g.line.batted && `${g.line.runs} (${g.line.balls}) ${g.line.fours}×4 ${g.line.sixes}×6${g.line.balls ? ` SR ${((100 * g.line.runs) / g.line.balls).toFixed(0)}` : ''}`,
                          g.line.bowled && `${overs(g.line.legalBalls)}-${g.line.maidens}-${g.line.runsConceded}-${g.line.wickets}${g.line.legalBalls ? ` Econ ${((6 * g.line.runsConceded) / g.line.legalBalls).toFixed(1)}` : ''} ${g.line.dots} dots`,
                          (g.line.catches || g.line.stumpings || g.line.runOuts) && `${g.line.catches}c ${g.line.stumpings}st ${g.line.runOuts}ro`,
                        ].filter(Boolean).join(' · ') || 'Did not bat or bowl'}
                      </span>
                    </span>
                    <span className="text-right font-semibold tabular-nums">
                      {pts(g.totalHalfPoints)}
                      {g.flags.length > 0 && <span title="Data flag" className="ml-1 text-amber-500">⚑</span>}
                    </span>
                  </summary>
                  <div className="mb-3 rounded-lg bg-zinc-50 p-3 text-sm dark:bg-zinc-950">
                    {(['regulation', 'super_over'] as const).map((phase) => {
                      const cs = g.components.filter((c) => c.phase === phase);
                      if (cs.length === 0) return null;
                      return (
                        <div key={phase} className="mb-2">
                          <p className="text-xs font-semibold uppercase text-zinc-500">{phase === 'regulation' ? 'Regulation' : 'Super Over'}</p>
                          {cs.map((c, i) => (
                            <p key={i} className="flex justify-between"><span>{LABELS[c.code] ?? c.code} <span className="text-zinc-500">{c.quantity}</span></span><span className="tabular-nums">{c.halfPoints > 0 ? '+' : ''}{pts(c.halfPoints)}</span></p>
                          ))}
                        </div>
                      );
                    })}
                    <p className="flex justify-between border-t border-zinc-200 pt-1 font-semibold dark:border-zinc-800"><span>Total ({g.rulesVersion})</span><span>{pts(g.totalHalfPoints)}</span></p>
                    {g.flags.map((f, i) => <p key={i} className="mt-1 text-xs text-amber-600">⚑ {f.code}: {f.detail}</p>)}
                  </div>
                </details>
              </li>
            ))}
          </ul>
        </Card>
      ) : (
        <Card title="History">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-zinc-500">
                <tr><th className="py-1">Season</th><th className="text-right">M</th><th className="text-right">Pts</th><th className="text-right">Per</th><th className="text-right">Best</th><th className="text-right">Worst</th><th className="text-right">Rank</th><th className="pl-3">Bat</th><th>Bowl</th><th>Field</th></tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                {page.history.map((h) => (
                  <tr key={h.year} className="whitespace-nowrap">
                    <td className="py-1.5">{h.year}</td>
                    <td className="text-right tabular-nums">{h.matches}</td>
                    <td className="text-right font-semibold tabular-nums">{pts(h.totalHalfPoints)}</td>
                    <td className="text-right tabular-nums">{pts(h.perMatch)}</td>
                    <td className="text-right tabular-nums">{pts(h.best)}</td>
                    <td className="text-right tabular-nums">{pts(h.worst)}</td>
                    <td className="text-right">{h.rank ? `${p.position} #${h.rank}` : '–'}</td>
                    <td className="pl-3 text-zinc-500">{h.runs} r, {h.fours}×4, {h.sixes}×6</td>
                    <td className="text-zinc-500">{h.wickets} w, {overs(h.legalBalls)} ov</td>
                    <td className="text-zinc-500">{h.catches}c {h.stumpings}st {h.runOuts}ro</td>
                  </tr>
                ))}
                <tr className="font-semibold">
                  <td className="py-1.5">Career</td>
                  <td className="text-right tabular-nums">{page.career.matches}</td>
                  <td className="text-right tabular-nums">{pts(page.career.totalHalfPoints)}</td>
                  <td className="text-right tabular-nums">{page.career.matches ? pts(page.career.totalHalfPoints / page.career.matches) : '–'}</td>
                  <td className="text-right tabular-nums">{pts(page.career.best)}</td>
                  <td className="text-right tabular-nums">{pts(page.career.worst)}</td>
                  <td colSpan={4} />
                </tr>
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {overview.season && (
        <RosterMove
          seasonId={overview.season.id}
          playerId={p.id}
          availability={availability}
          myTeam={myTeam ? { id: myTeam.id, faab: myTeam.faab } : null}
          teamName={(id) => teamNames.get(id) ?? '?'}
          isCommish={isCommish}
          fixtures={page.gameLog.filter((g) => g.year === overview.season!.year).map((g) => ({ fixtureSmId: g.fixtureSmId, round: g.round }))}
        />
      )}
      {isCommish && overview.season && (
        <PlayerAdmin playerId={p.id} position={p.position} overridden={p.positionOverridden} manual={p.manual} linked={Boolean(p.sportmonksId)} active={page.pool?.active ?? false} inPool={Boolean(page.pool)} flash={sp} />
      )}
    </>
  );
}
