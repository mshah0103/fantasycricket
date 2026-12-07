import { asc, eq } from 'drizzle-orm';
import { member, type Db, type Role } from '@fc/db';

export interface MemberActor {
  kind: 'member';
  memberId: number;
  leagueId: number;
  email: string;
  role: Role;
}
/** Who is acting. `system` is the worker or a CLI run by the commissioner on the server. */
export type Actor = { kind: 'system' } | MemberActor;

export const SYSTEM: Actor = { kind: 'system' };

/** The actor is not allowed to do this. */
export class PermissionError extends Error {
  override name = 'PermissionError';
}
/** The request is not valid in the league's current state. */
export class LeagueError extends Error {
  override name = 'LeagueError';
}

export function normalizeEmail(email: string): string {
  const e = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw new LeagueError(`"${email}" is not an email address`);
  return e;
}

/** The member with this email (first league by id if several), or null. */
export async function actorForEmail(db: Db, email: string): Promise<MemberActor | null> {
  const e = email.trim().toLowerCase();
  const [m] = await db.select().from(member).where(eq(member.email, e)).orderBy(asc(member.id)).limit(1);
  return m ? { kind: 'member', memberId: m.id, leagueId: m.leagueId, email: m.email, role: m.role } : null;
}

export async function isAllowedEmail(db: Db, email: string | null | undefined): Promise<boolean> {
  if (!email) return false;
  return (await actorForEmail(db, email)) !== null;
}

export function isCommissioner(actor: Actor, leagueId: number): boolean {
  return actor.kind === 'system' || (actor.leagueId === leagueId && actor.role === 'commissioner');
}

export function requireCommissioner(actor: Actor, leagueId: number): void {
  if (!isCommissioner(actor, leagueId)) throw new PermissionError('Only the commissioner can do this');
}

export function requireMemberOf(actor: Actor, leagueId: number): void {
  if (actor.kind === 'member' && actor.leagueId !== leagueId) throw new PermissionError('Not a member of this league');
}

