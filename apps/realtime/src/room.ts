import { and, eq } from 'drizzle-orm';
import { team, type Db } from '@fc/db';
import {
  auctionCommand, auctionTeams, auctionTick, currentSeason, getAuction, LeagueError, PermissionError, type AuctionCommand,
  type MemberActor,
} from '@fc/league';
import { z } from 'zod';

const amount = z.number().int().min(0).max(1000);
const id = z.number().int().positive();
export const CommandSchema: z.ZodType<AuctionCommand> = z.discriminatedUnion('type', [
  z.object({ type: z.literal('start') }),
  z.object({ type: z.literal('nominate'), playerId: id, amount }),
  z.object({ type: z.literal('bid'), amount }),
  z.object({ type: z.literal('pause') }),
  z.object({ type: z.literal('resume') }),
  z.object({ type: z.literal('timers'), nominationSeconds: z.number().int(), bidSeconds: z.number().int() }),
  z.object({ type: z.literal('undo') }),
  z.object({ type: z.literal('edit'), lot: id, playerId: id.optional(), teamId: id.optional(), price: amount.optional() }),
]) as never;

export interface Snapshot {
  type: 'state';
  serverNow: string;
  version: number;
  state: Awaited<ReturnType<typeof getAuction>> extends infer A ? (A extends { state: infer S } ? S : never) : never;
  teams: Awaited<ReturnType<typeof auctionTeams>>;
}

export async function snapshot(db: Db, seasonId: number): Promise<Snapshot | null> {
  const a = await getAuction(db, seasonId);
  if (!a) return null;
  return { type: 'state', serverNow: new Date().toISOString(), version: a.version, state: a.state, teams: await auctionTeams(db, seasonId, a.state) };
}

export async function seasonForActor(db: Db, actor: MemberActor) {
  return currentSeason(db, actor.leagueId);
}

export async function myTeamId(db: Db, actor: MemberActor, seasonId: number) {
  const [t] = await db.select().from(team).where(and(eq(team.seasonId, seasonId), eq(team.memberId, actor.memberId)));
  return t?.id ?? null;
}

/** Runs one client message; returns an error string for the sender, or null on success. */
export async function handleMessage(db: Db, actor: MemberActor, seasonId: number, raw: string): Promise<string | null> {
  let msg: unknown;
  try {
    msg = JSON.parse(raw);
  } catch {
    return 'Bad message';
  }
  const parsed = CommandSchema.safeParse(msg);
  if (!parsed.success) return 'Bad command';
  try {
    await auctionCommand(db, actor, seasonId, parsed.data);
    return null;
  } catch (e) {
    if (e instanceof LeagueError || e instanceof PermissionError) return e.message;
    throw e;
  }
}

export { auctionTick };
