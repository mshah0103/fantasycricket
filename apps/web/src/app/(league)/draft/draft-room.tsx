'use client';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';

export interface PoolPlayer {
  id: number;
  name: string;
  position: string | null;
  franchise: string | null;
  lastPts: number | null;
  lastRank: number | null;
  proj: number | null;
}

type Lot = { lot: number; playerId: number; nominatorTeamId: number; highBid: number; highTeamId: number; bids: number; deadline: string; auto: boolean };
type Sale = { lot: number; playerId: number; teamId: number; price: number; at: string; auto: boolean };
type State = {
  status: 'not_started' | 'nominating' | 'bidding' | 'paused' | 'complete';
  config: { budget: number; rosterSize: number; minBid: number; nominationSeconds: number; bidSeconds: number };
  order: number[];
  nominator: number;
  nominationDeadline: string | null;
  lot: Lot | null;
  sales: Sale[];
  paused: { from: string; remainingMs: number } | null;
};
type TeamRow = { teamId: number; name: string; spent: number; count: number; maxBid: number };
type Snapshot = { type: 'state'; serverNow: string; version: number; state: State; teams: TeamRow[] };

const btn = 'rounded-lg px-3 py-2 text-sm font-medium disabled:opacity-40';
const primary = `${btn} bg-zinc-900 text-white dark:bg-white dark:text-zinc-900`;
const subtle = `${btn} border border-zinc-300 dark:border-zinc-700`;

export function DraftRoom({ players, myTeamId, isCommish, year, realtimeUrl }: { players: PoolPlayer[]; myTeamId: number | null; isCommish: boolean; year: number; realtimeUrl: string | null }) {
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [offset, setOffset] = useState(0); // server clock − local clock
  const [conn, setConn] = useState<'connecting' | 'open' | 'closed'>('connecting');
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const [filter, setFilter] = useState({ q: '', pos: '', available: true });
  const [nomPlayer, setNomPlayer] = useState<number | null>(null);
  const [nomBid, setNomBid] = useState(1);
  const [custom, setCustom] = useState('');
  const ws = useRef<WebSocket | null>(null);

  useEffect(() => {
    let stopped = false;
    let retry: ReturnType<typeof setTimeout>;
    const connect = () => {
      const url = realtimeUrl ?? `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
      const sock = new WebSocket(url);
      ws.current = sock;
      setConn('connecting');
      sock.onopen = () => setConn('open');
      sock.onmessage = (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'state') {
          setSnap(msg);
          setOffset(Date.parse(msg.serverNow) - Date.now());
        } else if (msg.type === 'error') {
          setError(msg.message);
          setTimeout(() => setError(null), 4000);
        }
      };
      sock.onclose = () => {
        setConn('closed');
        // Reconnect: the server sends the full state on connect (spec §8).
        if (!stopped) retry = setTimeout(connect, 1500);
      };
    };
    connect();
    const timer = setInterval(() => setNow(Date.now()), 200);
    return () => {
      stopped = true;
      clearTimeout(retry);
      clearInterval(timer);
      ws.current?.close();
    };
  }, [realtimeUrl]);

  const send = (cmd: Record<string, unknown>) => ws.current?.send(JSON.stringify(cmd));
  const byId = useMemo(() => new Map(players.map((p) => [p.id, p])), [players]);
  const st = snap?.state;
  const teams = new Map((snap?.teams ?? []).map((t) => [t.teamId, t]));
  const sold = new Map((st?.sales ?? []).map((s) => [s.playerId, s]));
  const me = myTeamId !== null ? teams.get(myTeamId) : undefined;
  const nominatorId: number | null = st && (st.status === 'nominating' || (st.status === 'paused' && st.paused?.from === 'nominating')) ? (st.order[st.nominator] ?? null) : null;
  const myTurn = st?.status === 'nominating' && nominatorId === myTeamId;
  const deadline = st?.status === 'bidding' ? st.lot?.deadline : st?.status === 'nominating' ? st.nominationDeadline : null;
  const secondsLeft = deadline ? Math.max(0, Math.ceil((Date.parse(deadline) - (now + offset)) / 1000)) : st?.paused ? Math.ceil(st.paused.remainingMs / 1000) : null;
  const lotPlayer = st?.lot ? byId.get(st.lot.playerId) : undefined;
  const canBid = st?.status === 'bidding' && me && st.lot && st.lot.highTeamId !== myTeamId && me.maxBid > st.lot.highBid;

  const list = players
    .filter((p) => (filter.available ? !sold.has(p.id) && st?.lot?.playerId !== p.id : true))
    .filter((p) => (filter.pos ? p.position === filter.pos : true))
    .filter((p) => (filter.q ? p.name.toLowerCase().includes(filter.q.toLowerCase()) : true))
    .sort((a, b) => (b.proj ?? -1e9) - (a.proj ?? -1e9));

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between text-xs text-zinc-500">
        <span>Auction draft · {year}</span>
        <span className={conn === 'open' ? 'text-emerald-600' : 'text-amber-600'}>{conn === 'open' ? '● live' : conn === 'connecting' ? '● connecting…' : '● reconnecting…'}</span>
      </div>
      {error && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950 dark:text-red-200">{error}</p>}

      <section className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
        {!st ? (
          <p className="text-sm text-zinc-500">Loading…</p>
        ) : st.status === 'not_started' ? (
          <p className="text-sm">The draft hasn&apos;t started. Order: {st.order.map((id) => teams.get(id)?.name).join(' → ')}</p>
        ) : st.status === 'complete' ? (
          <p className="font-semibold">The draft is complete. 🏏</p>
        ) : st.lot ? (
          <div className="flex items-center gap-4">
            <div className="min-w-0 flex-1">
              <p className="text-xs uppercase text-zinc-500">On the block{st.lot.auto && ' (auto-nominated)'}</p>
              <p className="truncate text-xl font-semibold">{lotPlayer ? <Link href={`/players/${lotPlayer.id}`} target="_blank">{lotPlayer.name}</Link> : `#${st.lot.playerId}`}</p>
              <p className="text-sm text-zinc-500">{lotPlayer?.position} · {lotPlayer?.franchise} · proj {lotPlayer?.proj ?? '–'}</p>
              <p className="mt-1 text-lg">
                <b>{st.lot.highBid}M</b> <span className="text-sm text-zinc-500">{teams.get(st.lot.highTeamId)?.name}</span>
              </p>
            </div>
            <div className={`text-4xl font-bold tabular-nums ${secondsLeft !== null && secondsLeft <= 5 ? 'text-red-600' : ''}`}>{st.status === 'paused' ? '⏸' : secondsLeft}</div>
          </div>
        ) : (
          <div className="flex items-center justify-between">
            <p>
              <span className="text-xs uppercase text-zinc-500">Nominating</span>
              <br />
              <b>{nominatorId !== null ? teams.get(nominatorId)?.name : ''}</b>
              {myTurn && <span className="ml-2 rounded bg-amber-400 px-1.5 text-xs font-semibold text-black">Your turn</span>}
            </p>
            <div className="text-4xl font-bold tabular-nums">{st.status === 'paused' ? '⏸' : secondsLeft}</div>
          </div>
        )}
        {st?.status === 'paused' && <p className="mt-2 text-sm text-amber-600">Paused by the commissioner.</p>}

        {canBid && st?.lot && me && (
          <div className="mt-3 flex flex-wrap gap-2">
            {[1, 2, 5].map((inc) => {
              const v = st.lot!.highBid + inc;
              return v <= me.maxBid ? <button key={inc} className={primary} onClick={() => send({ type: 'bid', amount: v })}>{v}M</button> : null;
            })}
            <form className="flex gap-1" onSubmit={(e) => { e.preventDefault(); send({ type: 'bid', amount: Number(custom) }); setCustom(''); }}>
              <input value={custom} onChange={(e) => setCustom(e.target.value)} inputMode="numeric" placeholder="M" className="w-16 rounded-lg border border-zinc-300 px-2 text-sm dark:border-zinc-700 dark:bg-zinc-950" />
              <button className={subtle}>Bid</button>
            </form>
          </div>
        )}
        {me && <p className="mt-2 text-xs text-zinc-500">You: {me.count}/{st?.config.rosterSize} players · {st ? st.config.budget - me.spent : 0}M left · max bid {me.maxBid}M</p>}

        {myTurn && (
          <form className="mt-3 flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); if (nomPlayer) send({ type: 'nominate', playerId: nomPlayer, amount: nomBid }); }}>
            <span className="self-center text-sm">{nomPlayer ? byId.get(nomPlayer)?.name : 'Pick a player below'}</span>
            <input type="number" min={1} max={me?.maxBid} value={nomBid} onChange={(e) => setNomBid(Number(e.target.value))} className="w-20 rounded-lg border border-zinc-300 px-2 text-sm dark:border-zinc-700 dark:bg-zinc-950" />
            <button className={primary} disabled={!nomPlayer}>Nominate</button>
          </form>
        )}
      </section>

      {isCommish && st && <CommishControls st={st} send={send} teams={snap!.teams} byId={byId} />}

      <section className="grid gap-4 md:grid-cols-[1fr_16rem]">
        <div className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
          <div className="mb-2 flex flex-wrap gap-2 text-sm">
            <input value={filter.q} onChange={(e) => setFilter({ ...filter, q: e.target.value })} placeholder="Search" className="min-w-0 flex-1 rounded-lg border border-zinc-300 px-2 py-1 dark:border-zinc-700 dark:bg-zinc-950" />
            <select value={filter.pos} onChange={(e) => setFilter({ ...filter, pos: e.target.value })} className="rounded-lg border border-zinc-300 px-2 dark:border-zinc-700 dark:bg-zinc-950">
              <option value="">All</option>
              {['WK', 'BAT', 'ALL', 'BWL'].map((p) => <option key={p}>{p}</option>)}
            </select>
            <label className="flex items-center gap-1 text-zinc-500"><input type="checkbox" checked={filter.available} onChange={(e) => setFilter({ ...filter, available: e.target.checked })} /> Available</label>
          </div>
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-zinc-500">
              <tr><th>Player</th><th>Pos</th><th>IPL</th><th className="text-right">{year - 1}</th><th className="text-right">Rk</th><th className="text-right">Proj</th><th /></tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
              {list.slice(0, 300).map((p) => {
                const s = sold.get(p.id);
                return (
                  <tr key={p.id} className={nomPlayer === p.id ? 'bg-amber-50 dark:bg-amber-950' : ''}>
                    <td className="py-1"><Link href={`/players/${p.id}`} target="_blank" className="hover:underline">{p.name}</Link></td>
                    <td>{p.position ?? '–'}</td>
                    <td className="text-zinc-500">{p.franchise ?? ''}</td>
                    <td className="text-right tabular-nums">{p.lastPts ?? '–'}</td>
                    <td className="text-right tabular-nums text-zinc-500">{p.lastRank ?? ''}</td>
                    <td className="text-right tabular-nums font-semibold">{p.proj ?? '–'}</td>
                    <td className="pl-2 text-right">
                      {s ? <span className="text-xs text-zinc-500">{teams.get(s.teamId)?.name} {s.price}M</span>
                        : myTurn ? <button className="text-xs underline" onClick={() => setNomPlayer(p.id)}>Pick</button> : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <aside className="flex flex-col gap-4">
          <div className="rounded-xl border border-zinc-200 bg-white p-4 text-sm dark:border-zinc-800 dark:bg-zinc-900">
            <h2 className="mb-2 font-semibold">Teams</h2>
            <ul className="flex flex-col gap-1">
              {(snap?.teams ?? []).map((t) => (
                <li key={t.teamId} className={`flex justify-between ${t.teamId === myTeamId ? 'font-semibold' : ''}`}>
                  <span className="truncate">{t.name}</span>
                  <span className="tabular-nums text-zinc-500">{t.count}/{st?.config.rosterSize} · {(st?.config.budget ?? 0) - t.spent}M</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="rounded-xl border border-zinc-200 bg-white p-4 text-sm dark:border-zinc-800 dark:bg-zinc-900">
            <h2 className="mb-2 font-semibold">Recent sales</h2>
            <ul className="flex flex-col gap-1">
              {[...(st?.sales ?? [])].reverse().slice(0, 12).map((s) => (
                <li key={s.lot} className="flex justify-between gap-2"><span className="truncate">{byId.get(s.playerId)?.name ?? `#${s.playerId}`}</span><span className="shrink-0 text-zinc-500">{teams.get(s.teamId)?.name} {s.price}M</span></li>
              ))}
            </ul>
          </div>
        </aside>
      </section>
    </div>
  );
}

function CommishControls({ st, send, teams, byId }: { st: State; send: (c: Record<string, unknown>) => void; teams: TeamRow[]; byId: Map<number, PoolPlayer> }) {
  const [nom, setNom] = useState(String(st.config.nominationSeconds));
  const [bidS, setBidS] = useState(String(st.config.bidSeconds));
  const [edit, setEdit] = useState({ lot: '', teamId: '', price: '' });
  return (
    <details className="rounded-xl border border-dashed border-zinc-300 p-4 text-sm dark:border-zinc-700">
      <summary className="cursor-pointer font-semibold">Commissioner controls</summary>
      <div className="mt-3 flex flex-wrap gap-2">
        {st.status === 'not_started' && <button className={primary} onClick={() => send({ type: 'start' })}>Start the draft</button>}
        {(st.status === 'nominating' || st.status === 'bidding') && <button className={subtle} onClick={() => send({ type: 'pause' })}>Pause</button>}
        {st.status === 'paused' && <button className={primary} onClick={() => send({ type: 'resume' })}>Resume</button>}
        <button className={subtle} disabled={!!st.lot || st.sales.length === 0} onClick={() => confirm('Undo the last sale?') && send({ type: 'undo' })}>Undo last sale</button>
      </div>
      <form className="mt-3 flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); send({ type: 'timers', nominationSeconds: Number(nom), bidSeconds: Number(bidS) }); }}>
        Nomination <input value={nom} onChange={(e) => setNom(e.target.value)} className="w-14 rounded border px-1 dark:bg-zinc-950" />s
        Bid <input value={bidS} onChange={(e) => setBidS(e.target.value)} className="w-14 rounded border px-1 dark:bg-zinc-950" />s
        <button className={subtle}>Set timers</button>
      </form>
      <form className="mt-3 flex flex-wrap items-center gap-2" onSubmit={(e) => {
        e.preventDefault();
        send({ type: 'edit', lot: Number(edit.lot), ...(edit.teamId ? { teamId: Number(edit.teamId) } : {}), ...(edit.price ? { price: Number(edit.price) } : {}) });
      }}>
        <select value={edit.lot} onChange={(e) => setEdit({ ...edit, lot: e.target.value })} className="rounded border px-1 dark:bg-zinc-950">
          <option value="">Edit sale…</option>
          {[...st.sales].reverse().map((s) => <option key={s.lot} value={s.lot}>#{s.lot} {byId.get(s.playerId)?.name} → {teams.find((t) => t.teamId === s.teamId)?.name} {s.price}M</option>)}
        </select>
        <select value={edit.teamId} onChange={(e) => setEdit({ ...edit, teamId: e.target.value })} className="rounded border px-1 dark:bg-zinc-950">
          <option value="">same team</option>
          {teams.map((t) => <option key={t.teamId} value={t.teamId}>{t.name}</option>)}
        </select>
        <input value={edit.price} onChange={(e) => setEdit({ ...edit, price: e.target.value })} placeholder="price" className="w-16 rounded border px-1 dark:bg-zinc-950" />
        <button className={subtle} disabled={!edit.lot}>Save</button>
      </form>
    </details>
  );
}
