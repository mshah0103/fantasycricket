import { and, eq, isNull } from 'drizzle-orm';
import { fixture, player, roster } from '@fc/db';
import { CORRECTABLE_FIELDS, ROSTER_LIMIT, type Availability } from '@fc/league';
import { Card } from '@/components/card';
import { LocalTime } from '@/components/local-time';
import { db } from '@/lib/db';
import { addFreeAgentAction, claimAction, correctStatAction, dropAction } from '../../actions';

const input = 'rounded-lg border border-zinc-300 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950';
const button = 'rounded-lg bg-zinc-900 px-3 py-2 text-sm font-medium text-white dark:bg-white dark:text-zinc-900';

async function myRoster(seasonId: number, teamId: number) {
  return db
    .select({ playerId: roster.playerId, name: player.name, position: player.position, dropQueuedAt: roster.dropQueuedAt })
    .from(roster)
    .innerJoin(player, eq(player.id, roster.playerId))
    .where(and(eq(roster.seasonId, seasonId), eq(roster.teamId, teamId), isNull(roster.droppedAt)));
}

/** Add / claim / drop for the viewer's team (spec §9), and the commissioner's stat correction form (spec §13). */
export async function RosterMove({
  seasonId,
  playerId,
  availability,
  myTeam,
  teamName,
  isCommish,
  fixtures,
}: {
  seasonId: number;
  playerId: number;
  availability: Availability | undefined;
  myTeam: { id: number; faab: number } | null;
  teamName: (id: number) => string;
  isCommish: boolean;
  fixtures: { fixtureSmId: string; round: string | null }[];
}) {
  const mine = myTeam ? await myRoster(seasonId, myTeam.id) : [];
  const full = mine.length >= ROSTER_LIMIT;
  const dropSelect = (required: boolean) => (
    <select name="dropPlayerId" required={required} defaultValue="" className={`${input} min-w-0 flex-1`}>
      <option value="">{required ? 'Drop…' : 'No drop'}</option>
      {mine.filter((m) => !m.dropQueuedAt).map((m) => <option key={m.playerId} value={m.playerId}>Drop {m.name} ({m.position ?? '?'})</option>)}
    </select>
  );
  const hidden = myTeam && (
    <>
      <input type="hidden" name="teamId" value={myTeam.id} />
      <input type="hidden" name="playerId" value={playerId} />
    </>
  );
  const seasonFixtures = fixtures.length
    ? await db.select({ sm: fixture.sportmonksId }).from(fixture).where(eq(fixture.seasonId, seasonId))
    : [];
  const correctable = fixtures.filter((f) => seasonFixtures.some((x) => x.sm === f.fixtureSmId));

  return (
    <>
      {availability && myTeam && (
        <Card title="Roster">
          {availability.kind === 'rostered' && availability.teamId === myTeam.id && (
            <form action={dropAction} className="flex items-center gap-2">
              {hidden}
              <input type="hidden" name="back" value="/moves" />
              <p className="flex-1 text-sm text-zinc-500">
                {availability.dropQueued ? 'Leaving after his locked gameweek closes (cancel on Moves).' : 'On your roster. A locked player’s drop waits until his gameweek closes.'}
              </p>
              {!availability.dropQueued && <button className={button}>Drop</button>}
            </form>
          )}
          {availability.kind === 'rostered' && availability.teamId !== myTeam.id && (
            <p className="text-sm text-zinc-500">On {teamName(availability.teamId)}. Offer a trade from Moves.</p>
          )}
          {availability.kind === 'free_agent' && (
            <form action={addFreeAgentAction} className="flex flex-col gap-2 sm:flex-row">
              {hidden}
              {dropSelect(full)}
              <button className={button}>Add now</button>
            </form>
          )}
          {availability.kind === 'waivers' && (
            <form action={claimAction} className="flex flex-col gap-2">
              {hidden}
              <p className="text-sm text-zinc-500">
                On waivers until <LocalTime iso={availability.until} />. Blind FAAB bid; you have {myTeam.faab}M. 0 is allowed.
              </p>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input name="bid" type="number" min={0} max={myTeam.faab} step={1} required defaultValue={0} className={`${input} w-24`} aria-label="Bid (M)" />
                {dropSelect(full)}
                <button className={button}>Claim</button>
              </div>
            </form>
          )}
          {availability.kind === 'unavailable' && <p className="text-sm text-zinc-500">{availability.reason}.</p>}
        </Card>
      )}
      {isCommish && correctable.length > 0 && (
        <Card title="Stat correction">
          <form action={correctStatAction} className="flex flex-col gap-2">
            <input type="hidden" name="playerId" value={playerId} />
            <div className="flex flex-col gap-2 sm:flex-row">
              <select name="fixtureSmId" className={`${input} flex-1`}>
                {correctable.map((f) => <option key={f.fixtureSmId} value={f.fixtureSmId}>{f.round ?? f.fixtureSmId}</option>)}
              </select>
              <select name="field" className={input}>
                {Object.entries(CORRECTABLE_FIELDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
              <input name="value" type="number" min={0} placeholder="Value" className={`${input} w-24`} aria-label="Value" />
            </div>
            <input name="reason" required placeholder="Reason (shown in the activity log)" className={input} />
            <p className="text-xs text-zinc-500">Overrides the source for that field and rescores. Leave the value empty to go back to the source. On a final gameweek this reopens, rescores and closes it again.</p>
            <button className={`${button} self-start`}>Save correction</button>
          </form>
        </Card>
      )}
    </>
  );
}
