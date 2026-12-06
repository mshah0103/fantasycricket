import { describe, it, expect } from 'vitest';
import { eq } from 'drizzle-orm';
import { league, member, session, team, user } from '@fc/db';
import {
  assignTeam, bootstrapLeague, inviteMember, isAllowedEmail, listActivity, LeagueError, PermissionError,
  removeMember, renameTeam, setCoCommissioner,
} from '../src/index';
import { COMMISH, logKinds, setup } from './helpers';

describe('bootstrapLeague', () => {
  it('creates the league, season, commissioner and 12 teams once', async () => {
    const { db, close, leagueId } = await setup();
    const again = await bootstrapLeague(db, { name: 'Friends League', year: 2027, commissionerEmail: ' Commish@Example.com ' });
    expect(again.leagueId).toBe(leagueId);
    expect(await db.select().from(league)).toHaveLength(1);
    expect(await db.select().from(team)).toHaveLength(12);
    expect(await logKinds(db)).toEqual(['league_bootstrapped']);
    await close();
  });
});

describe('members', () => {
  it('invites with a normalized email and logs it', async () => {
    const { db, close, leagueId, commish } = await setup();
    const m = await inviteMember(db, commish, leagueId, '  Friend@Gmail.COM ');
    expect(m.email).toBe('friend@gmail.com');
    expect(await isAllowedEmail(db, 'FRIEND@gmail.com')).toBe(true);
    expect(await isAllowedEmail(db, 'stranger@gmail.com')).toBe(false);
    const log = await listActivity(db, leagueId);
    expect(log[0]).toMatchObject({ kind: 'member_invited', actorEmail: COMMISH });
    await expect(inviteMember(db, commish, leagueId, 'friend@gmail.com')).rejects.toThrow(LeagueError);
    await expect(inviteMember(db, commish, leagueId, 'not-an-email')).rejects.toThrow(LeagueError);
    await close();
  });

  it('only lets the commissioner invite, and a refused action logs nothing', async () => {
    const { db, close, leagueId, managers } = await setup({ managers: 1 });
    const before = await logKinds(db);
    await expect(inviteMember(db, managers[0]!, leagueId, 'x@y.com')).rejects.toThrow(PermissionError);
    expect(await logKinds(db)).toEqual(before);
    await close();
  });

  it('keeps at most one co-commissioner', async () => {
    const { db, close, leagueId, commish, managers } = await setup({ managers: 2 });
    await setCoCommissioner(db, commish, leagueId, managers[0]!.memberId);
    await setCoCommissioner(db, commish, leagueId, managers[1]!.memberId);
    const roles = Object.fromEntries((await db.select().from(member)).map((m) => [m.email, m.role]));
    expect(roles).toEqual({ [COMMISH]: 'commissioner', 'm1@example.com': 'manager', 'm2@example.com': 'co_commissioner' });
    await expect(setCoCommissioner(db, commish, leagueId, commish.memberId)).rejects.toThrow(LeagueError);
    await setCoCommissioner(db, commish, leagueId, null);
    expect((await db.select().from(member)).filter((m) => m.role === 'co_commissioner')).toHaveLength(0);
    await close();
  });

  it('removing a member unassigns their team, ends their sessions and blocks sign-in', async () => {
    const { db, close, leagueId, commish, managers } = await setup({ managers: 1 });
    const [t] = await db.select().from(team).limit(1);
    await assignTeam(db, commish, t!.id, managers[0]!.memberId);
    await db.insert(user).values({ id: 'u1', name: 'M1', email: 'm1@example.com' });
    await db.insert(session).values({ id: 's1', token: 'tok', userId: 'u1', expiresAt: new Date(Date.now() + 1e9) });
    await removeMember(db, commish, leagueId, managers[0]!.memberId);
    expect((await db.select().from(team).where(eq(team.id, t!.id)))[0]!.memberId).toBeNull();
    expect(await db.select().from(session)).toHaveLength(0);
    expect(await isAllowedEmail(db, 'm1@example.com')).toBe(false);
    await expect(removeMember(db, commish, leagueId, commish.memberId)).rejects.toThrow(LeagueError);
    await close();
  });
});

describe('teams', () => {
  it('a member manages at most one team', async () => {
    const { db, close, commish, managers } = await setup({ managers: 1 });
    const [t1, t2] = await db.select().from(team).orderBy(team.id).limit(2);
    await assignTeam(db, commish, t1!.id, managers[0]!.memberId);
    await expect(assignTeam(db, commish, t2!.id, managers[0]!.memberId)).rejects.toThrow(/already manages Team 1/);
    await assignTeam(db, commish, t1!.id, managers[0]!.memberId); // reassigning the same team is fine
    await assignTeam(db, commish, t1!.id, null);
    await assignTeam(db, commish, t2!.id, managers[0]!.memberId);
    await close();
  });

  it('managers rename only their own team; names are unique and trimmed', async () => {
    const { db, close, commish, managers } = await setup({ managers: 2 });
    const [t1, t2] = await db.select().from(team).orderBy(team.id).limit(2);
    await assignTeam(db, commish, t1!.id, managers[0]!.memberId);
    await renameTeam(db, managers[0]!, t1!.id, '  Mumbai   Mavericks ');
    expect((await db.select().from(team).where(eq(team.id, t1!.id)))[0]!.name).toBe('Mumbai Mavericks');
    await expect(renameTeam(db, managers[1]!, t1!.id, 'Mine now')).rejects.toThrow(PermissionError);
    await expect(renameTeam(db, commish, t2!.id, 'Mumbai Mavericks')).rejects.toThrow(LeagueError);
    await expect(renameTeam(db, commish, t2!.id, 'x'.repeat(41))).rejects.toThrow(LeagueError);
    await renameTeam(db, commish, t2!.id, 'Chennai Chargers');
    await close();
  });
});
