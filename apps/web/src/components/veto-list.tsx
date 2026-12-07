import { inArray } from 'drizzle-orm';
import { player } from '@fc/db';
import { openTrades } from '@fc/league';
import { db } from '@/lib/db';
import { vetoTradeAction } from '@/app/(league)/actions';

/** Open trades the viewer may veto (spec §10.1): `only` filters to the trades they hold the veto for. */
export async function VetoList({ seasonId, teamNames, only }: { seasonId: number; teamNames: Map<number, string>; only: (t: { proposerTeamId: number; receiverTeamId: number }) => boolean }) {
  const trades = (await openTrades(db, seasonId)).filter(only);
  if (trades.length === 0) return <p className="text-sm text-zinc-500">No open trades to review.</p>;
  const ids = [...new Set(trades.flatMap((t) => t.players.map((p) => p.playerId)))];
  const names = new Map(ids.length ? (await db.select({ id: player.id, name: player.name }).from(player).where(inArray(player.id, ids))).map((p) => [p.id, p.name]) : []);
  return (
    <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
      {trades.map((t) => (
        <li key={t.id} className="py-2 text-sm">
          <p>
            {teamNames.get(t.proposerTeamId)} ↔ {teamNames.get(t.receiverTeamId)}: {t.players.map((p) => names.get(p.playerId)).join(', ') || 'FAAB only'}
            {(t.faabFromProposer > 0 || t.faabFromReceiver > 0) && ` · FAAB ${t.faabFromProposer}M / ${t.faabFromReceiver}M`}
            <span className="text-zinc-500"> · {t.status}</span>
          </p>
          <form action={vetoTradeAction} className="mt-1 flex gap-2">
            <input type="hidden" name="tradeId" value={t.id} />
            <input name="reason" required placeholder="Reason (shown to everyone)" className="min-w-0 flex-1 rounded-lg border border-zinc-300 px-3 py-1.5 text-sm dark:border-zinc-700 dark:bg-zinc-950" />
            <button className="rounded-lg border border-red-300 px-3 py-1.5 text-sm text-red-700 dark:border-red-800 dark:text-red-300">Veto</button>
          </form>
        </li>
      ))}
    </ul>
  );
}
