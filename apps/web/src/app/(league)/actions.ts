'use server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import {
  assignTeam, buildSeasonGameweeks, generateSchedule, inviteMember, LeagueError, PermissionError,
  publishSchedule, reassignFixture, removeMember, renameTeam, setCoCommissioner, setPlayerPosition, setPlayerActive,
  linkPlayer, addPlayerManually, setupAuction, moveLineupPlayer, closeGameweek, reopenGameweek,
  addFreeAgent, submitClaim, dropPlayer, cancelQueuedDrop, cancelClaim, proposeTrade, respondToTrade, cancelTrade,
  vetoTrade, forceAdd, forceDrop, correctStat, CORRECTABLE_FIELDS, setFixtureVoided, requestRepull, type CorrectableField,
  createAccessLink,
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

// --- M4: transactions ---------------------------------------------------------------------------------------
const optionalPlayer = z.union([z.literal('').transform(() => null), z.null().transform(() => null), id]);
const whole = z.coerce.number().int().min(0);
const ids = (form: FormData, name: string) => form.getAll(name).map((v) => id.parse(v));
const playerBack = (form: FormData) => `/players/${id.parse(form.get('playerId'))}`;

export async function addFreeAgentAction(form: FormData) {
  await run(playerBack(form), 'Added to your roster.', ({ viewer }) =>
    addFreeAgent(db, viewer.actor, id.parse(form.get('teamId')), id.parse(form.get('playerId')), optionalPlayer.parse(form.get('dropPlayerId'))),
  );
}

export async function claimAction(form: FormData) {
  await run(playerBack(form), 'Claim saved. It processes at the next 03:00 ET run once he clears waivers.', ({ viewer }) =>
    submitClaim(db, viewer.actor, id.parse(form.get('teamId')), id.parse(form.get('playerId')), whole.parse(form.get('bid')), optionalPlayer.parse(form.get('dropPlayerId'))),
  );
}

export async function dropAction(form: FormData) {
  const back = z.enum(['/moves', '/team']).catch('/moves').parse(form.get('back'));
  await run(back, 'Done.', ({ viewer }) => dropPlayer(db, viewer.actor, id.parse(form.get('teamId')), id.parse(form.get('playerId'))));
}

export async function cancelDropAction(form: FormData) {
  await run('/moves', 'Drop cancelled.', ({ viewer }) => cancelQueuedDrop(db, viewer.actor, id.parse(form.get('teamId')), id.parse(form.get('playerId'))));
}

export async function cancelClaimAction(form: FormData) {
  await run('/moves', 'Claim cancelled.', ({ viewer }) => cancelClaim(db, viewer.actor, id.parse(form.get('claimId'))));
}

export async function proposeTradeAction(form: FormData) {
  await run('/moves', 'Trade proposed.', ({ viewer }) =>
    proposeTrade(db, viewer.actor, {
      proposerTeamId: id.parse(form.get('teamId')),
      receiverTeamId: id.parse(form.get('withTeamId')),
      give: ids(form, 'give'),
      get: ids(form, 'get'),
      faabGive: whole.parse(form.get('faabGive') || 0),
      faabGet: whole.parse(form.get('faabGet') || 0),
      drops: ids(form, 'drop'),
    }),
  );
}

export async function respondTradeAction(form: FormData) {
  const accept = form.get('decision') === 'accept';
  await run('/moves', accept ? 'Trade accepted.' : 'Trade rejected.', ({ viewer }) =>
    respondToTrade(db, viewer.actor, id.parse(form.get('tradeId')), accept, ids(form, 'drop')),
  );
}

export async function cancelTradeAction(form: FormData) {
  await run('/moves', 'Trade withdrawn.', ({ viewer }) => cancelTrade(db, viewer.actor, id.parse(form.get('tradeId'))));
}

export async function vetoTradeAction(form: FormData) {
  await run('/commissioner', 'Trade vetoed.', ({ viewer }) => vetoTrade(db, viewer.actor, id.parse(form.get('tradeId')), z.string().parse(form.get('reason'))));
}

export async function forceAddAction(form: FormData) {
  await run('/commissioner', 'Player added.', ({ viewer }) =>
    forceAdd(db, viewer.actor, id.parse(form.get('teamId')), id.parse(form.get('playerId')), optionalPlayer.parse(form.get('dropPlayerId')), z.string().parse(form.get('reason'))),
  );
}

export async function forceDropAction(form: FormData) {
  await run('/commissioner', 'Player dropped.', ({ viewer }) =>
    forceDrop(db, viewer.actor, id.parse(form.get('teamId')), id.parse(form.get('playerId')), z.string().parse(form.get('reason'))),
  );
}

export async function correctStatAction(form: FormData) {
  await run(playerBack(form), 'Correction saved and rescored.', ({ viewer, overview }) =>
    correctStat(
      db,
      viewer.actor,
      overview.season!.id,
      id.parse(form.get('playerId')),
      z.string().regex(/^\d+$/).parse(form.get('fixtureSmId')),
      z.enum(Object.keys(CORRECTABLE_FIELDS) as [CorrectableField, ...CorrectableField[]]).parse(form.get('field')),
      form.get('value') === '' ? null : whole.parse(form.get('value')),
      z.string().parse(form.get('reason')),
    ),
  );
}

export async function fixtureVoidAction(form: FormData) {
  await run('/health', 'Fixture updated.', ({ viewer }) => setFixtureVoided(db, viewer.actor, id.parse(form.get('fixtureId')), form.get('voided') === '1'));
}

export async function repullAction(form: FormData) {
  await run('/health', 'Re-pull requested: the worker picks it up within a minute.', ({ viewer }) => requestRepull(db, viewer.actor, id.parse(form.get('fixtureId'))));
}

export type AccessLinkResult = { url: string; purpose: 'invite' | 'reset'; email: string; expiresAt: string } | { error: string };

/** A one-time invite or password-reset link for a member. Returned to the page, never put in a URL or a log. */
export async function accessLinkAction(memberId: number): Promise<AccessLinkResult> {
  const { viewer, overview } = await getViewerLeague();
  try {
    const link = await createAccessLink(db, viewer.actor, overview.league.id, id.parse(memberId));
    const base = (process.env.BETTER_AUTH_URL ?? '').replace(/\/+$/, '');
    return { url: `${base}/link/${link.token}`, purpose: link.purpose, email: link.email, expiresAt: link.expiresAt.toISOString() };
  } catch (e) {
    if (e instanceof LeagueError || e instanceof PermissionError || e instanceof z.ZodError) {
      return { error: e instanceof z.ZodError ? 'Check the form and try again.' : e.message };
    }
    throw e;
  }
}
