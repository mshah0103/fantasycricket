import { createServer } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import { createDb } from '@fc/db';
import { auctionTick, pauseIfRunning, type MemberActor } from '@fc/league';
import { actorFromCookie } from './auth';
import { handleMessage, myTeamId, seasonForActor, snapshot } from './room';

/**
 * The auction's realtime server (spec §14): it owns the clock. Commands and ticks go through `@fc/league`,
 * which persists each change (with an auction_event row) before this process broadcasts the new state.
 */
const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is not set');
const port = Number(process.env.PORT ?? 3001);
const { db } = createDb(url);

const rooms = new Map<number, Set<WebSocket>>(); // season id → sockets
const lastVersion = new Map<number, number>();
let queue: Promise<unknown> = Promise.resolve();
/** Every command and tick runs one at a time in this process (the database lock covers anything else). */
const serial = <T>(fn: () => Promise<T>): Promise<T> => {
  const p = queue.then(fn, fn);
  queue = p.catch(() => undefined);
  return p;
};

async function broadcast(seasonId: number) {
  const snap = await snapshot(db, seasonId);
  if (!snap) return;
  lastVersion.set(seasonId, snap.version);
  const msg = JSON.stringify(snap);
  for (const ws of rooms.get(seasonId) ?? []) if (ws.readyState === ws.OPEN) ws.send(msg);
}

const http = createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true, rooms: rooms.size }));
    return;
  }
  res.writeHead(404).end();
});
const wss = new WebSocketServer({ noServer: true });

http.on('upgrade', async (req, socket, head) => {
  if (!req.url?.startsWith('/ws')) return socket.destroy();
  const actor = await actorFromCookie(db, req.headers.cookie).catch(() => null);
  if (!actor) {
    socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
    return socket.destroy();
  }
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, actor));
});

wss.on('connection', async (ws: WebSocket, actor: MemberActor) => {
  const season = await seasonForActor(db, actor);
  if (!season) return ws.close(4004, 'No season');
  const seasonId = season.id;
  const room = rooms.get(seasonId) ?? new Set();
  room.add(ws);
  rooms.set(seasonId, room);
  ws.send(JSON.stringify({ type: 'hello', you: { email: actor.email, role: actor.role, teamId: await myTeamId(db, actor, seasonId) } }));
  const snap = await snapshot(db, seasonId);
  if (snap) ws.send(JSON.stringify(snap));
  ws.on('message', (data) =>
    serial(async () => {
      const err = await handleMessage(db, actor, seasonId, data.toString());
      if (err) ws.send(JSON.stringify({ type: 'error', message: err }));
      else await broadcast(seasonId);
    }).catch((e) => {
      console.error(e);
      ws.send(JSON.stringify({ type: 'error', message: 'Server error' }));
    }),
  );
  ws.on('close', () => room.delete(ws));
});

// The clock: tick every active room four times a second.
setInterval(() => {
  for (const seasonId of rooms.keys()) {
    void serial(async () => {
      const r = await auctionTick(db, seasonId);
      if (r || (await snapshot(db, seasonId))?.version !== lastVersion.get(seasonId)) await broadcast(seasonId);
    }).catch((e) => console.error('tick', e));
  }
}, 250);

// Keep-alive pings so proxies (Cloudflare) don't drop idle sockets.
setInterval(() => {
  for (const room of rooms.values()) for (const ws of room) if (ws.readyState === ws.OPEN) ws.ping();
}, 25000);

// After a restart, pause any running auction (the commissioner resumes it).
const { season } = await import('@fc/db');
for (const s of await db.select().from(season)) {
  const r = await pauseIfRunning(db, s.id).catch(() => null);
  if (r) console.log(`paused the running auction for season ${s.id} after a restart`);
}

http.listen(port, () => console.log(`realtime listening on :${port}`));
