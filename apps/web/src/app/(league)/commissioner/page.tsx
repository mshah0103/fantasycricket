import { redirect } from 'next/navigation';
import { franchiseNames, getAuction, getSeasonSchedule, membersWithPassword } from '@fc/league';
import { AccessLinkButton } from '@/components/access-link-button';
import { TzOffset } from '@/components/tz-offset';
import { Card } from '@/components/card';
import { VetoList } from '@/components/veto-list';
import { Flash } from '@/components/flash';
import { LocalTime } from '@/components/local-time';
import { db } from '@/lib/db';
import { getViewerLeague } from '@/lib/viewer';
import {
  assignTeamAction, buildGameweeksAction, forceAddAction, forceDropAction, closeGameweekAction, reopenGameweekAction, coCommissionerAction, generateScheduleAction, inviteAction,
  publishScheduleAction, reassignFixtureAction, removeMemberAction, renameTeamAction, addPlayerAction, setupDraftAction,
} from '../actions';
import { POSITIONS } from '@/lib/format';

const input = 'min-w-0 rounded-lg border border-zinc-300 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950';
const button = 'rounded-lg bg-zinc-900 px-3 py-2 text-sm font-medium text-white disabled:opacity-40 dark:bg-white dark:text-zinc-900';
const subtle = 'rounded-lg border border-zinc-300 px-3 py-2 text-sm dark:border-zinc-700';

export default async function CommissionerPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const { overview, isCommish, viewer } = await getViewerLeague();
  if (!isCommish) redirect('/');
  const flash = await searchParams;
  const season = overview.season;
  const schedule = season ? await getSeasonSchedule(db, season.id) : null;
  const published = Boolean(season?.schedulePublishedAt);
  const hasMatchups = schedule?.weeks.some((w) => w.matchups.length > 0) ?? false;
  const gameweeks = schedule?.weeks.filter((w) => w.gameweek) ?? [];
  const allFixtures = [...gameweeks.flatMap((w) => w.fixtures.map((f) => ({ f, gw: w.number }))), ...(schedule?.unassignedFixtures.map((f) => ({ f, gw: null })) ?? [])];
  const coCommish = overview.members.find((m) => m.role === 'co_commissioner');
  const draft = season ? await getAuction(db, season.id) : null;
  const franchises = [...(await franchiseNames(db)).entries()].sort((a, b) => a[1].name.localeCompare(b[1].name));
  const withPassword = await membersWithPassword(db, overview.league.id);
  const assigned = new Map(overview.teams.filter((t) => t.memberId).map((t) => [t.memberId!, t.name]));

  return (
    <>
      <Flash {...flash} />

      <Card title={`Managers (${overview.members.length})`}>
        <form action={inviteAction} className="mb-3 flex gap-2">
          <input name="email" type="email" required placeholder="friend@gmail.com" className={`${input} flex-1`} />
          <button className={button}>Invite</button>
        </form>
        <p className="mb-2 text-xs text-zinc-500">
          After inviting, use <b>Invite link</b> to get a one-time link to send them privately. If someone forgets their password or
          loses their authenticator, <b>Reset link</b> gives them a new one.
        </p>
        <ul className="divide-y divide-zinc-100 text-sm dark:divide-zinc-800">
          {overview.members.map((m) => (
            <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span>
                {m.email}
                <span className="text-zinc-500">
                  {m.role === 'commissioner' && ' · Commissioner'}
                  {m.role === 'co_commissioner' && ' · Co-commissioner'}
                  {assigned.has(m.id) ? ` · ${assigned.get(m.id)}` : ' · no team'}
                  {!withPassword.has(m.id) && ' · not signed up'}
                </span>
              </span>
              <span className="flex items-center gap-3">
                <AccessLinkButton memberId={m.id} hasPassword={withPassword.has(m.id)} />
                {m.role !== 'commissioner' && (
                  <form action={removeMemberAction}>
                    <input type="hidden" name="memberId" value={m.id} />
                    <button className="text-red-600 hover:underline">Remove</button>
                  </form>
                )}
              </span>
            </li>
          ))}
        </ul>
        <form action={coCommissionerAction} className="mt-3 flex gap-2">
          <select name="memberId" defaultValue={coCommish?.id ?? ''} className={`${input} flex-1`}>
            <option value="">No co-commissioner</option>
            {overview.members.filter((m) => m.role !== 'commissioner').map((m) => (
              <option key={m.id} value={m.id}>{m.email}</option>
            ))}
          </select>
          <button className={subtle}>Set co-commissioner</button>
        </form>
        <p className="mt-1 text-xs text-zinc-500">The co-commissioner holds the veto on trades involving your team.</p>
      </Card>

      <Card title="Teams">
        <ul className="flex flex-col gap-3">
          {overview.teams.map((t) => (
            <li key={t.id} className="flex flex-col gap-2 sm:flex-row">
              <form action={renameTeamAction} className="flex flex-1 gap-2">
                <input type="hidden" name="teamId" value={t.id} />
                <input type="hidden" name="back" value="/commissioner" />
                <input name="name" defaultValue={t.name} maxLength={40} className={`${input} flex-1`} />
                <button className={subtle}>Rename</button>
              </form>
              <form action={assignTeamAction} className="flex flex-1 gap-2">
                <input type="hidden" name="teamId" value={t.id} />
                <select name="memberId" defaultValue={t.memberId ?? ''} className={`${input} flex-1`}>
                  <option value="">Unassigned</option>
                  {overview.members.map((m) => (
                    <option key={m.id} value={m.id}>{m.email}</option>
                  ))}
                </select>
                <button className={subtle}>Assign</button>
              </form>
            </li>
          ))}
        </ul>
      </Card>

      <Card title="Gameweeks">
        <p className="mb-3 text-sm text-zinc-500">
          {allFixtures.length} fixtures imported, {gameweeks.length} gameweeks of {season?.fixturesPerGameweek ?? 5}.
          Import fixtures on the server with <code>pnpm league:import-fixtures --year {season?.year}</code>.
        </p>
        <form action={buildGameweeksAction}>
          <button className={button} disabled={allFixtures.length === 0}>
            {gameweeks.length > 0 ? 'Rebuild gameweeks' : 'Build gameweeks'}
          </button>
        </form>
        {gameweeks.length > 0 && (
          <p className="mt-1 text-xs text-zinc-500">Rebuilding clears manual reassignments. It's only allowed before GW1 goes live.</p>
        )}
        {allFixtures.length > 0 && gameweeks.length > 0 && (
          <form action={reassignFixtureAction} className="mt-4 flex flex-col gap-2 sm:flex-row">
            <select name="fixtureId" className={`${input} flex-1`}>
              {allFixtures.map(({ f, gw }) => (
                <option key={f.id} value={f.id}>
                  {f.round ?? f.sportmonksId} ({gw ? `GW${gw}` : 'none'})
                </option>
              ))}
            </select>
            <select name="gameweek" className={input}>
              <option value="">No gameweek</option>
              {gameweeks.map((w) => (
                <option key={w.number} value={w.number}>GW{w.number}</option>
              ))}
            </select>
            <button className={subtle}>Reassign</button>
          </form>
        )}
        {gameweeks.some((w) => w.gameweek!.state !== 'upcoming') && (
          <div className="mt-4 border-t border-zinc-100 pt-3 dark:border-zinc-800">
            <h3 className="mb-1 text-sm font-medium">Close or reopen</h3>
            <p className="mb-2 text-xs text-zinc-500">
              The worker closes a finished gameweek at the next 03:00 ET run. Close one early only if you must; reopening
              unsettles its matchups until it closes again. Both are logged.
            </p>
            <ul className="flex flex-col gap-2">
              {gameweeks.filter((w) => w.gameweek!.state !== 'upcoming').map((w) => (
                <li key={w.number} className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="w-28">GW{w.number} · {w.gameweek!.state.replace('_', ' ')}</span>
                  {w.gameweek!.state === 'final' ? (
                    <form action={reopenGameweekAction} className="flex flex-1 gap-2">
                      <input type="hidden" name="gameweekId" value={w.gameweek!.id} />
                      <input name="reason" required placeholder="Reason (shown to everyone)" className={`${input} min-w-0 flex-1`} />
                      <button className={subtle}>Reopen</button>
                    </form>
                  ) : (
                    <form action={closeGameweekAction}>
                      <input type="hidden" name="gameweekId" value={w.gameweek!.id} />
                      <button className={subtle}>Close now</button>
                    </form>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </Card>

      {season && (
        <Card title="Trades">
          <p className="mb-2 text-xs text-zinc-500">Veto before the trade processes. Trades involving your own team are the co-commissioner&apos;s to veto.</p>
          <VetoList
            seasonId={season.id}
            teamNames={new Map(overview.teams.map((t) => [t.id, t.name]))}
            only={(t) => {
              const mine = overview.teams.find((x) => x.memberId === viewer.actor.memberId)?.id;
              return t.proposerTeamId !== mine && t.receiverTeamId !== mine;
            }}
          />
        </Card>
      )}

      {season && (
        <Card title="Rosters">
          <p className="mb-2 text-xs text-zinc-500">Force an add or a drop to settle a dispute. It skips waivers and locks, keeps the 12-player limit, and is logged with your reason. Use player ids from the player page address.</p>
          <form action={forceAddAction} className="mb-3 flex flex-col gap-2 sm:flex-row">
            <select name="teamId" className={input}>{overview.teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
            <input name="playerId" required inputMode="numeric" placeholder="Add player id" className={`${input} w-32`} />
            <input name="dropPlayerId" inputMode="numeric" placeholder="Drop id (optional)" className={`${input} w-36`} />
            <input name="reason" required placeholder="Reason" className={`${input} flex-1`} />
            <button className={subtle}>Force add</button>
          </form>
          <form action={forceDropAction} className="flex flex-col gap-2 sm:flex-row">
            <select name="teamId" className={input}>{overview.teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
            <input name="playerId" required inputMode="numeric" placeholder="Drop player id" className={`${input} w-32`} />
            <input name="reason" required placeholder="Reason" className={`${input} flex-1`} />
            <button className={subtle}>Force drop</button>
          </form>
        </Card>
      )}

      <Card title="Players">
        <p className="mb-3 text-sm text-zinc-500">
          The pool syncs from the IPL squads (<code>pnpm league:sync-squads --year {season?.year}</code>). Override a position,
          deactivate or link a player from his page. Add a player Sportmonks doesn&apos;t have yet here.
        </p>
        <form action={addPlayerAction} className="flex flex-col gap-2 sm:flex-row">
          <input name="name" required placeholder="Player name" className={`${input} flex-1`} />
          <select name="position" className={input}>{POSITIONS.map((p) => <option key={p}>{p}</option>)}</select>
          <select name="franchise" className={input}>
            <option value="">No franchise</option>
            {franchises.map(([id, f]) => <option key={id} value={id}>{f.code ?? f.name}</option>)}
          </select>
          <button className={subtle}>Add player</button>
        </form>
      </Card>

      <Card title="Auction draft">
        {draft && draft.state.status !== 'not_started' ? (
          <p className="text-sm">The draft is {draft.state.status === 'complete' ? 'complete' : 'running'}. Controls are in the <a href="/draft" className="underline">draft room</a>.</p>
        ) : (
          <form action={setupDraftAction} className="flex flex-col gap-2 text-sm">
            <p className="text-zinc-500">
              Randomizes the nomination order (and the waiver tie-break order used before any results) from a seed.
              You can redo this until you start the draft from the draft room.
              {draft && ` Current order seed: set.`}
            </p>
            <div className="flex flex-wrap gap-2">
              <label className="flex items-center gap-1">Draft time <input type="datetime-local" name="draftAt" className={input} /></label>
              <TzOffset />
              <label className="flex items-center gap-1">Nomination <input name="nominationSeconds" defaultValue={draft?.state.config.nominationSeconds ?? 60} className={`${input} w-16`} />s</label>
              <label className="flex items-center gap-1">Bid <input name="bidSeconds" defaultValue={draft?.state.config.bidSeconds ?? 15} className={`${input} w-16`} />s</label>
              <input name="seed" inputMode="numeric" placeholder="seed (optional)" className={`${input} w-36`} />
            </div>
            <div><button className={button}>{draft ? 'Redo draft setup' : 'Set up the draft'}</button></div>
          </form>
        )}
      </Card>

      <Card title="Matchup schedule">
        {published ? (
          <p className="text-sm">
            Published <LocalTime iso={new Date(season!.schedulePublishedAt!).toISOString()} /> (seed {season!.scheduleSeed}).
          </p>
        ) : (
          <>
            <p className="mb-3 text-sm text-zinc-500">
              A single round robin over GW1–GW{overview.teams.length - 1}, from a random seed you can reuse.
              {hasMatchups && ` Current draft seed: ${season?.scheduleSeed}.`}
            </p>
            <div className="flex flex-wrap gap-2">
              <form action={generateScheduleAction} className="flex gap-2">
                <input name="seed" inputMode="numeric" placeholder="seed (optional)" className={`${input} w-36`} />
                <button className={hasMatchups ? subtle : button}>{hasMatchups ? 'Regenerate' : 'Generate'}</button>
              </form>
              <form action={publishScheduleAction}>
                <button className={button} disabled={!hasMatchups}>Publish</button>
              </form>
            </div>
            <p className="mt-1 text-xs text-zinc-500">Publishing is final. Check the draft on the Schedule tab first.</p>
          </>
        )}
      </Card>
    </>
  );
}
