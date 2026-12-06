import 'server-only';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { actorForEmail, getLeagueOverview, isCommissioner, type MemberActor } from '@fc/league';
import { auth } from './auth';
import { db } from './db';

/**
 * The signed-in member, re-checked against the member table on every request, so removing a member
 * locks them out at once even with a live session cookie.
 */
export async function getViewer(): Promise<{ actor: MemberActor; name: string; image: string | null }> {
  const s = await auth.api.getSession({ headers: await headers() });
  if (!s) redirect('/sign-in');
  const actor = await actorForEmail(db, s.user.email);
  if (!actor) redirect('/sign-in?error=not_invited');
  return { actor, name: s.user.name, image: s.user.image ?? null };
}

export async function getViewerLeague() {
  const viewer = await getViewer();
  const overview = await getLeagueOverview(db, viewer.actor.leagueId);
  if (!overview) redirect('/sign-in?error=not_invited');
  const myTeam = overview.teams.find((t) => t.memberId === viewer.actor.memberId) ?? null;
  return { viewer, overview, myTeam, isCommish: isCommissioner(viewer.actor, overview.league.id) };
}
