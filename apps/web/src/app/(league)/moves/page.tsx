import Link from 'next/link';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { player, roster } from '@fc/db';
import { teamTransactions } from '@fc/league';
import { tradeEarliestRun } from '@fc/rules';
import { Card } from '@/components/card';
import { VetoList } from '@/components/veto-list';
import { Flash } from '@/components/flash';
import { LocalTime } from '@/components/local-time';
import { db } from '@/lib/db';
import { getViewerLeague } from '@/lib/viewer';
import {
  cancelClaimAction, cancelDropAction, cancelTradeAction, proposeTradeAction, respondTradeAction,
} from '../actions';

const input = 'rounded-lg border border-zinc-300 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950';
const button = 'rounded-lg bg-zinc-900 px-3 py-1.5 text-sm font-medium text-white dark:bg-white dark:text-zinc-900';
const subtle = 'rounded-lg border border-zinc-300 px-3 py-1.5 text-sm dark:border-zinc-700';

async function rosterOf(seasonId: number, teamId: number) {
  return db
    .select({ playerId: roster.playerId, name: player.name, position: player.position, dropQueuedAt: roster.dropQueuedAt })
    .from(roster)
    .innerJoin(player, eq(player.id, roster.playerId))
    .where(and(eq(roster.seasonId, seasonId), eq(roster.teamId, teamId), isNull(roster.droppedAt)))
    .orderBy(player.name);
}

export default async function MovesPage({ searchParams }: { searchParams: Promise<{ with?: string; ok?: string; error?: string }> }) {
  const { overview, myTeam, viewer } = await getViewerLeague();
  const sp = await searchParams;
  if (!overview.season || !myTeam) return <Card title="Moves"><p className="text-sm text-zinc-500">You don&apos;t have a team yet.</p></Card>;
  const seasonId = overview.season.id;
  const tx = await teamTransactions(db, myTeam.id);
  const mine = await rosterOf(seasonId, myTeam.id);
  const names = new Map(overview.teams.map((t) => [t.id, t.name]));
  const tradePlayerIds = [...new Set(tx.trades.flatMap((t) => [...t.players.map((p) => p.playerId), ...t.drops.map((d) => d.playerId)]))];
  const pname = new Map(
    tradePlayerIds.length ? (await db.select({ id: player.id, name: player.name }).from(player).where(inArray(player.id, tradePlayerIds))).map((p) => [p.id, p.name]) : [],
  );
  const commishIds = new Set(overview.members.filter((m) => m.role === 'commissioner').map((m) => m.id));
  const commishTeams = new Set(overview.teams.filter((t) => t.memberId !== null && commishIds.has(t.memberId)).map((t) => t.id));
  const withTeam = overview.teams.find((t) => t.id === Number(sp.with) && t.id !== myTeam.id);
  const theirs = withTeam ? await rosterOf(seasonId, withTeam.id) : [];
  const pending = tx.claims.filter((c) => c.c.status === 'pending');
  const queued = mine.filter((m) => m.dropQueuedAt);
  const deadlinePassed = tx.deadline !== null && Date.now() >= tx.deadline.getTime();

  const describe = (t: (typeof tx.trades)[number]) => {
    const side = (teamId: number) => {
      const ps = t.players.filter((p) => p.fromTeamId === teamId).map((p) => pname.get(p.playerId) ?? '?');
      const faab = teamId === t.proposerTeamId ? t.faabFromProposer : t.faabFromReceiver;
      return [...ps, ...(faab ? [`${faab}M FAAB`] : [])].join(', ') || 'nothing';
    };
    return (
      <>
        <b>{names.get(t.proposerTeamId)}</b> send {side(t.proposerTeamId)} · <b>{names.get(t.receiverTeamId)}</b> send {side(t.receiverTeamId)}
        {t.drops.length > 0 && <span className="text-zinc-500"> · drops: {t.drops.map((d) => pname.get(d.playerId)).join(', ')}</span>}
      </>
    );
  };

  return (
    <>
      <Flash ok={sp.ok} error={sp.error} />
      <Card title="My moves" action={<span className="text-sm"><b>{myTeam.faab}M</b> <span className="text-zinc-500">FAAB left</span></span>}>
        <p className="text-sm text-zinc-500">
          Add free agents and claim players on waivers from their <Link href="/players?avail=1" className="underline">player pages</Link>.
          Claims, trades and queued drops process in the daily 03:00 ET run.
        </p>
        {queued.length > 0 && (
          <>
            <h3 className="mt-3 text-xs font-semibold uppercase tracking-wide text-zinc-500">Queued drops</h3>
            <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
              {queued.map((q) => (
                <li key={q.playerId} className="flex items-center justify-between py-1.5 text-sm">
                  <span>{q.name} leaves after his locked gameweek closes</span>
                  <form action={cancelDropAction}>
                    <input type="hidden" name="teamId" value={myTeam.id} />
                    <input type="hidden" name="playerId" value={q.playerId} />
                    <button className={subtle}>Keep him</button>
                  </form>
                </li>
              ))}
            </ul>
          </>
        )}
        <h3 className="mt-3 text-xs font-semibold uppercase tracking-wide text-zinc-500">Waiver claims</h3>
        {tx.claims.length === 0 && <p className="text-sm text-zinc-500">None yet.</p>}
        <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
          {tx.claims.map(({ c, name }) => (
            <li key={c.id} className="flex items-center justify-between gap-2 py-1.5 text-sm">
              <span>
                {name} · {c.bid}M{c.dropPlayerId && ` · drop ${mine.find((m) => m.playerId === c.dropPlayerId)?.name ?? 'a player'}`}
                <span className="text-zinc-500"> · {c.status}{c.reason && `: ${c.reason}`}</span>
              </span>
              {c.status === 'pending' && (
                <form action={cancelClaimAction}>
                  <input type="hidden" name="claimId" value={c.id} />
                  <button className={subtle}>Cancel</button>
                </form>
              )}
            </li>
          ))}
        </ul>
        {pending.length > 0 && <p className="mt-1 text-xs text-zinc-500">Bids are blind. Highest bid wins; ties go to the team lower in the standings.</p>}
      </Card>

      <Card title="Trades" action={tx.deadline && <span className="text-xs text-zinc-500">Deadline <LocalTime iso={tx.deadline.toISOString()} /></span>}>
        {tx.trades.length === 0 && <p className="text-sm text-zinc-500">No trades yet.</p>}
        <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
          {tx.trades.map((t) => {
            const incoming = t.receiverTeamId === myTeam.id && t.status === 'proposed';
            const myIn = t.players.filter((p) => p.fromTeamId !== myTeam.id).length;
            const myOut = t.players.filter((p) => p.fromTeamId === myTeam.id).length;
            const needDrops = Math.max(0, mine.length + myIn - myOut - 12);
            return (
              <li key={t.id} className="py-2 text-sm">
                <p>{describe(t)}</p>
                <p className="text-xs text-zinc-500">
                  {t.status}
                  {t.status === 'accepted' && t.acceptedAt && <> · processes at the first 03:00 ET run from <LocalTime iso={tradeEarliestRun(t.acceptedAt).toISOString()} /> with no locked players</>}
                  {t.reason && ` · ${t.reason}`}
                </p>
                {incoming && (
                  <form action={respondTradeAction} className="mt-2 flex flex-col gap-2">
                    <input type="hidden" name="tradeId" value={t.id} />
                    {needDrops > 0 && (
                      <fieldset className="text-xs">
                        <legend className="mb-1 text-zinc-500">Pick {needDrops} to drop (unlocked players only)</legend>
                        <div className="flex flex-wrap gap-2">
                          {mine.filter((m) => !t.players.some((p) => p.playerId === m.playerId)).map((m) => (
                            <label key={m.playerId} className="flex items-center gap-1"><input type="checkbox" name="drop" value={m.playerId} /> {m.name}</label>
                          ))}
                        </div>
                      </fieldset>
                    )}
                    <div className="flex gap-2">
                      <button name="decision" value="accept" className={button}>Accept</button>
                      <button name="decision" value="reject" className={subtle}>Reject</button>
                    </div>
                  </form>
                )}
                {t.proposerTeamId === myTeam.id && t.status === 'proposed' && (
                  <form action={cancelTradeAction} className="mt-2">
                    <input type="hidden" name="tradeId" value={t.id} />
                    <button className={subtle}>Withdraw</button>
                  </form>
                )}
              </li>
            );
          })}
        </ul>
      </Card>

      {viewer.actor.role === 'co_commissioner' && (
        <Card title="Commissioner's trades">
          <p className="mb-2 text-xs text-zinc-500">As co-commissioner you hold the veto on trades involving the commissioner&apos;s team.</p>
          <VetoList seasonId={seasonId} teamNames={names} only={(t) => [t.proposerTeamId, t.receiverTeamId].some((id) => commishTeams.has(id))} />
        </Card>
      )}

      <Card title="Propose a trade">
        {deadlinePassed ? (
          <p className="text-sm text-zinc-500">The trade deadline has passed.</p>
        ) : (
          <>
            <form className="mb-3 flex gap-2">
              <select name="with" defaultValue={withTeam?.id ?? ''} className={`${input} flex-1`}>
                <option value="" disabled>Trade with…</option>
                {overview.teams.filter((t) => t.id !== myTeam.id).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
              <button className={subtle}>Choose</button>
            </form>
            {withTeam && (
              <form action={proposeTradeAction} className="flex flex-col gap-3 text-sm">
                <input type="hidden" name="teamId" value={myTeam.id} />
                <input type="hidden" name="withTeamId" value={withTeam.id} />
                <div className="grid gap-3 sm:grid-cols-2">
                  <fieldset>
                    <legend className="mb-1 font-medium">You send</legend>
                    {mine.filter((m) => !m.dropQueuedAt).map((m) => (
                      <label key={m.playerId} className="flex items-center gap-2 py-0.5"><input type="checkbox" name="give" value={m.playerId} /> {m.name} <span className="text-xs text-zinc-500">{m.position}</span></label>
                    ))}
                    <label className="mt-1 flex items-center gap-2">FAAB <input name="faabGive" type="number" min={0} max={myTeam.faab} defaultValue={0} className={`${input} w-20 py-1`} />M</label>
                  </fieldset>
                  <fieldset>
                    <legend className="mb-1 font-medium">{withTeam.name} send</legend>
                    {theirs.filter((m) => !m.dropQueuedAt).map((m) => (
                      <label key={m.playerId} className="flex items-center gap-2 py-0.5"><input type="checkbox" name="get" value={m.playerId} /> {m.name} <span className="text-xs text-zinc-500">{m.position}</span></label>
                    ))}
                    <label className="mt-1 flex items-center gap-2">FAAB <input name="faabGet" type="number" min={0} defaultValue={0} className={`${input} w-20 py-1`} />M</label>
                  </fieldset>
                </div>
                <fieldset>
                  <legend className="mb-1 text-xs text-zinc-500">If you&apos;d go over 12 players, also drop (unlocked players):</legend>
                  <div className="flex flex-wrap gap-2 text-xs">
                    {mine.filter((m) => !m.dropQueuedAt).map((m) => (
                      <label key={m.playerId} className="flex items-center gap-1"><input type="checkbox" name="drop" value={m.playerId} /> {m.name}</label>
                    ))}
                  </div>
                </fieldset>
                <button className={`${button} self-start`}>Propose</button>
              </form>
            )}
          </>
        )}
      </Card>
    </>
  );
}
