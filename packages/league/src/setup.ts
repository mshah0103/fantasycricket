import { and, asc, eq, inArray, ne } from 'drizzle-orm';
import { league, member, season, session, team, user, type Db } from '@fc/db';
import {
  LeagueError, PermissionError, normalizeEmail, requireCommissioner, type Actor,
} from './actor';
import { logActivity } from './activity';
import { inTx } from './tx';

export interface BootstrapInput {
  name: string;
  year: number;
  commissionerEmail: string;
  teamCount?: number;
}

/**
 * Creates the league, its season, the commissioner and the teams. Idempotent: an existing league
 * with this name is reused, and an existing season for the year is left as it is.
 */
export async function bootstrapLeague(db: Db, input: BootstrapInput) {
  const teamCount = input.teamCount ?? 12;
  const email = normalizeEmail(input.commissionerEmail);
  return inTx(db, async (tx) => {
    let [l] = await tx.select().from(league).where(eq(league.name, input.name)).limit(1);
    const created: string[] = [];
    if (!l) {
      [l] = await tx.insert(league).values({ name: input.name }).returning();
      created.push('league');
    }
    const leagueId = l!.id;
    let [m] = await tx.select().from(member).where(and(eq(member.leagueId, leagueId), eq(member.email, email)));
    if (!m) {
      [m] = await tx.insert(member).values({ leagueId, email, role: 'commissioner' }).returning();
      created.push('commissioner');
    } else if (m.role !== 'commissioner') {
      [m] = await tx.update(member).set({ role: 'commissioner' }).where(eq(member.id, m.id)).returning();
    }
    let [s] = await tx.select().from(season).where(and(eq(season.leagueId, leagueId), eq(season.year, input.year)));
    if (!s) {
      [s] = await tx.insert(season).values({ leagueId, year: input.year }).returning();
      await tx.insert(team).values(
        Array.from({ length: teamCount }, (_, i) => ({ seasonId: s!.id, name: `Team ${i + 1}` })),
      );
      created.push(`season ${input.year} with ${teamCount} teams`);
    }
    if (created.length > 0) {
      await logActivity(tx, leagueId, { kind: 'system' }, 'league_bootstrapped', `Set up ${created.join(', ')}`, {
        year: input.year,
        commissionerEmail: email,
      });
    }
    return { leagueId, seasonId: s!.id, commissionerMemberId: m!.id };
  });
}

export async function inviteMember(db: Db, actor: Actor, leagueId: number, rawEmail: string) {
  requireCommissioner(actor, leagueId);
  const email = normalizeEmail(rawEmail);
  return inTx(db, async (tx) => {
    const [existing] = await tx
      .select()
      .from(member)
      .where(and(eq(member.leagueId, leagueId), eq(member.email, email)));
    if (existing) throw new LeagueError(`${email} is already invited`);
    const [m] = await tx.insert(member).values({ leagueId, email, role: 'manager' }).returning();
    await logActivity(tx, leagueId, actor, 'member_invited', `Invited ${email}`, { memberId: m!.id, email });
    return m!;
  });
}

async function getMember(tx: Db, leagueId: number, memberId: number) {
  const [m] = await tx.select().from(member).where(and(eq(member.id, memberId), eq(member.leagueId, leagueId)));
  if (!m) throw new LeagueError(`No member ${memberId} in this league`);
  return m;
}

/** Removes an invite or a manager. Their team becomes unassigned and their sessions end. */
export async function removeMember(db: Db, actor: Actor, leagueId: number, memberId: number) {
  requireCommissioner(actor, leagueId);
  return inTx(db, async (tx) => {
    const m = await getMember(tx, leagueId, memberId);
    if (m.role === 'commissioner') throw new LeagueError('The commissioner cannot be removed');
    const freed = await tx.update(team).set({ memberId: null }).where(eq(team.memberId, m.id)).returning();
    await tx.delete(member).where(eq(member.id, m.id));
    const users = await tx.select({ id: user.id }).from(user).where(eq(user.email, m.email));
    if (users.length > 0) await tx.delete(session).where(inArray(session.userId, users.map((u) => u.id)));
    await logActivity(tx, leagueId, actor, 'member_removed', `Removed ${m.email}`, {
      memberId: m.id,
      email: m.email,
      unassignedTeamIds: freed.map((t) => t.id),
    });
  });
}

/** Names the co-commissioner (or clears it with null). The previous one goes back to manager. */
export async function setCoCommissioner(db: Db, actor: Actor, leagueId: number, memberId: number | null) {
  requireCommissioner(actor, leagueId);
  return inTx(db, async (tx) => {
    const target = memberId === null ? null : await getMember(tx, leagueId, memberId);
    if (target?.role === 'commissioner') throw new LeagueError('The commissioner cannot also be co-commissioner');
    await tx
      .update(member)
      .set({ role: 'manager' })
      .where(and(eq(member.leagueId, leagueId), eq(member.role, 'co_commissioner')));
    if (target) await tx.update(member).set({ role: 'co_commissioner' }).where(eq(member.id, target.id));
    await logActivity(
      tx,
      leagueId,
      actor,
      'co_commissioner_set',
      target ? `Named ${target.email} co-commissioner` : 'Cleared the co-commissioner',
      { memberId: target?.id ?? null },
    );
  });
}

async function getTeamWithLeague(tx: Db, teamId: number) {
  const [row] = await tx
    .select({ team, leagueId: season.leagueId })
    .from(team)
    .innerJoin(season, eq(team.seasonId, season.id))
    .where(eq(team.id, teamId));
  if (!row) throw new LeagueError(`No team ${teamId}`);
  return row;
}

/** Assigns a team to a member (or unassigns it with null). A member manages at most one team a season. */
export async function assignTeam(db: Db, actor: Actor, teamId: number, memberId: number | null) {
  return inTx(db, async (tx) => {
    const { team: t, leagueId } = await getTeamWithLeague(tx, teamId);
    requireCommissioner(actor, leagueId);
    const m = memberId === null ? null : await getMember(tx, leagueId, memberId);
    if (m) {
      const [other] = await tx
        .select()
        .from(team)
        .where(and(eq(team.seasonId, t.seasonId), eq(team.memberId, m.id), ne(team.id, t.id)));
      if (other) throw new LeagueError(`${m.email} already manages ${other.name}`);
    }
    await tx.update(team).set({ memberId: m?.id ?? null }).where(eq(team.id, t.id));
    await logActivity(
      tx,
      leagueId,
      actor,
      'team_assigned',
      m ? `Assigned ${t.name} to ${m.email}` : `Unassigned ${t.name}`,
      { teamId: t.id, memberId: m?.id ?? null },
    );
  });
}

/** The commissioner can rename any team; a manager can rename their own. */
export async function renameTeam(db: Db, actor: Actor, teamId: number, rawName: string) {
  const name = rawName.trim().replace(/\s+/g, ' ');
  if (name.length < 1 || name.length > 40) throw new LeagueError('Team names are 1 to 40 characters');
  return inTx(db, async (tx) => {
    const { team: t, leagueId } = await getTeamWithLeague(tx, teamId);
    const own = actor.kind === 'member' && actor.leagueId === leagueId && t.memberId === actor.memberId;
    const commish = actor.kind === 'system' || (actor.leagueId === leagueId && actor.role === 'commissioner');
    if (!own && !commish) throw new PermissionError('You can only rename your own team');
    const [dupe] = await tx
      .select()
      .from(team)
      .where(and(eq(team.seasonId, t.seasonId), eq(team.name, name), ne(team.id, t.id)));
    if (dupe) throw new LeagueError(`Another team is already called ${name}`);
    await tx.update(team).set({ name }).where(eq(team.id, t.id));
    await logActivity(tx, leagueId, actor, 'team_renamed', `Renamed ${t.name} to ${name}`, {
      teamId: t.id,
      from: t.name,
      to: name,
    });
  });
}

export async function listMembers(db: Db, leagueId: number) {
  return db.select().from(member).where(eq(member.leagueId, leagueId)).orderBy(asc(member.id));
}
