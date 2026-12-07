'use server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import {
  assignTeam, buildSeasonGameweeks, generateSchedule, inviteMember, LeagueError, PermissionError,
  publishSchedule, reassignFixture, removeMember, renameTeam, setCoCommissioner, setPlayerPosition, setPlayerActive,
  linkPlayer, addPlayerManually, setupAuction, moveLineupPlayer, closeGameweek, reopenGameweek,
} from '@fc/league';
import type { Slot } from '@fc/rules';
import { db } from '@/lib/db';
import { getViewerLeague } from '@/lib/viewer';

const id = z.coerce.number().int().positive();
const optionalId = z.union([z.literal('').transform(() => null), id]);

/** Runs a league service as the signed-in member and redirects back with a message. */
async function run(back: string, ok: string, fn: (ctx: Awaited<ReturnType<typeof getViewerLeague>>) => Promise<unknown>) {
  const ctx = await getViewerLeague();
  let error: string | null = null;
  try {
    await fn(ctx);
  } catch (e) {
    if (e instanceof LeagueError || e instanceof PermissionError || e instanceof z.ZodError) {
      error = e instanceof z.ZodError ? 'Check the form and try again.' : e.message;
    } else {
      throw e;
    }
  }
  revalidatePath('/', 'layout');
  redirect(`${back}?${new URLSearchParams(error ? { error } : { ok })}`);
}

export async function inviteAction(form: FormData) {
  await run('/commissioner', 'Invited.', ({ viewer, overview }) =>
    inviteMember(db, viewer.actor, overview.league.id, z.string().parse(form.get('email'))),
  );
}

export async function removeMemberAction(form: FormData) {
  await run('/commissioner', 'Removed.', ({ viewer, overview }) =>
    removeMember(db, viewer.actor, overview.league.id, id.parse(form.get('memberId'))),
  );
}

export async function coCommissionerAction(form: FormData) {
  await run('/commissioner', 'Co-commissioner updated.', ({ viewer, overview }) =>
    setCoCommissioner(db, viewer.actor, overview.league.id, optionalId.parse(form.get('memberId') ?? '')),
  );
}

export async function assignTeamAction(form: FormData) {
  await run('/commissioner', 'Team updated.', ({ viewer }) =>
    assignTeam(db, viewer.actor, id.parse(form.get('teamId')), optionalId.parse(form.get('memberId') ?? '')),
  );
}

export async function renameTeamAction(form: FormData) {
  const back = z.string().regex(/^\/[a-z]*$/).catch('/').parse(form.get('back'));
  await run(back, 'Team renamed.', ({ viewer }) =>
    renameTeam(db, viewer.actor, id.parse(form.get('teamId')), z.string().parse(form.get('name'))),
  );
}

export async function buildGameweeksAction() {
  await run('/commissioner', 'Gameweeks built.', ({ viewer, overview }) =>
    buildSeasonGameweeks(db, viewer.actor, overview.season!.id),
  );
}

export async function reassignFixtureAction(form: FormData) {
  await run('/commissioner', 'Fixture reassigned.', ({ viewer }) =>
    reassignFixture(db, viewer.actor, id.parse(form.get('fixtureId')), optionalId.parse(form.get('gameweek') ?? '')),
  );
}

export async function generateScheduleAction(form: FormData) {
  const seed = z.union([z.literal('').transform(() => undefined), z.coerce.number().int().min(0)]).parse(form.get('seed') ?? '');
  await run('/commissioner', 'Draft schedule generated.', ({ viewer, overview }) =>
    generateSchedule(db, viewer.actor, overview.season!.id, seed),
  );
}

export async function publishScheduleAction() {
  await run('/commissioner', 'Schedule published.', ({ viewer, overview }) =>
    publishSchedule(db, viewer.actor, overview.season!.id),
  );
}

const position = z.enum(['WK', 'BAT', 'ALL', 'BWL']);

export async function setPositionAction(form: FormData) {
  const playerId = id.parse(form.get('playerId'));
  await run(`/players/${playerId}`, 'Position updated.', ({ viewer, overview }) =>
    setPlayerPosition(db, viewer.actor, overview.league.id, playerId, z.union([z.literal('').transform(() => null), position]).parse(form.get('position') ?? '')),
  );
}

export async function setActiveAction(form: FormData) {
  const playerId = id.parse(form.get('playerId'));
  await run(`/players/${playerId}`, 'Pool updated.', ({ viewer, overview }) =>
    setPlayerActive(db, viewer.actor, overview.season!.id, playerId, form.get('active') === '1'),
  );
}

export async function linkPlayerAction(form: FormData) {
  const playerId = id.parse(form.get('playerId'));
  await run(`/players/${playerId}`, 'Linked.', ({ viewer, overview }) =>
    linkPlayer(db, viewer.actor, overview.league.id, playerId, z.string().parse(form.get('sportmonksId'))),
  );
}

export async function addPlayerAction(form: FormData) {
  await run('/commissioner', 'Player added.', ({ viewer, overview }) =>
    addPlayerManually(db, viewer.actor, overview.season!.id, {
      name: z.string().min(1).parse(form.get('name')),
      position: position.parse(form.get('position')),
      franchiseSmId: z.string().parse(form.get('franchise') ?? '') || null,
    }),
  );
}

export async function setupDraftAction(form: FormData) {
  const seed = z.union([z.literal('').transform(() => undefined), z.coerce.number().int().min(0)]).parse(form.get('seed') ?? '');
  const draftAtRaw = z.string().parse(form.get('draftAt') ?? '');
  const offset = z.coerce.number().int().parse(form.get('tzOffset') ?? '0'); // minutes, from the browser
  const draftAt = draftAtRaw ? new Date(Date.parse(`${draftAtRaw}:00Z`) + offset * 60000).toISOString() : null;
  await run('/commissioner', 'Draft set up.', ({ viewer, overview }) =>
    setupAuction(db, viewer.actor, overview.season!.id, {
      seed,
      draftAt,
      nominationSeconds: z.coerce.number().int().parse(form.get('nominationSeconds') ?? '60'),
      bidSeconds: z.coerce.number().int().parse(form.get('bidSeconds') ?? '15'),
    }),
  );
}

const slotTarget = z.string().regex(/^(WK|BAT|ALL|BWL|FLEX|BENCH):\d$/);

export async function moveLineupAction(form: FormData) {
  const teamId = id.parse(form.get('teamId'));
  const gw = id.parse(form.get('gameweek'));
  const back = `/team?${new URLSearchParams({ team: String(teamId), gw: String(gw) })}`;
  const ctx = await getViewerLeague();
  let error: string | null = null;
  try {
    const [slot, index] = slotTarget.parse(form.get('to')).split(':') as [Slot, string];
    await moveLineupPlayer(db, ctx.viewer.actor, teamId, id.parse(form.get('gameweekId')), id.parse(form.get('playerId')), { slot, index: Number(index) });
  } catch (e) {
    if (e instanceof LeagueError || e instanceof PermissionError || e instanceof z.ZodError) {
      error = e instanceof z.ZodError ? 'Pick a slot to move to.' : e.message;
    } else {
      throw e;
    }
  }
  revalidatePath('/team');
  redirect(`${back}&${new URLSearchParams(error ? { error } : { ok: 'Lineup saved.' })}`);
}

export async function closeGameweekAction(form: FormData) {
  await run('/commissioner', 'Gameweek closed.', ({ viewer }) => closeGameweek(db, viewer.actor, id.parse(form.get('gameweekId'))));
}

export async function reopenGameweekAction(form: FormData) {
  await run('/commissioner', 'Gameweek reopened.', ({ viewer }) =>
    reopenGameweek(db, viewer.actor, id.parse(form.get('gameweekId')), z.string().parse(form.get('reason'))),
  );
}
