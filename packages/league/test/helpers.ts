import { createTestDb } from '@fc/db/testing';
import { activityLog, type Db } from '@fc/db';
import { actorForEmail, bootstrapLeague, inviteMember, type MemberActor } from '../src/index';

export const COMMISH = 'commish@example.com';

export async function setup(opts: { managers?: number } = {}) {
  const { db, close } = await createTestDb();
  const ids = await bootstrapLeague(db, { name: 'Friends League', year: 2027, commissionerEmail: COMMISH });
  const commish = (await actorForEmail(db, COMMISH))!;
  const managers: MemberActor[] = [];
  for (let i = 1; i <= (opts.managers ?? 0); i++) {
    await inviteMember(db, commish, ids.leagueId, `m${i}@example.com`);
    managers.push((await actorForEmail(db, `m${i}@example.com`))!);
  }
  return { db, close, ...ids, commish, managers };
}

export async function logKinds(db: Db): Promise<string[]> {
  return (await db.select().from(activityLog).orderBy(activityLog.id)).map((r) => r.kind);
}

/** n league fixtures, two a day (10:00 and 14:00 UTC) from 2027-03-20, plus optional playoffs. */
export function iplFixtures(n = 70, playoffs = 4) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const d = new Date(Date.UTC(2027, 2, 20 + Math.floor(i / 2), i % 2 === 0 ? 10 : 14));
    out.push({
      sportmonksId: String(70000 + i + 1),
      matchNumber: i + 1,
      round: `${i + 1}th Match`,
      startingAt: d.toISOString(),
      localTeamSmId: '1',
      visitorTeamSmId: '2',
      status: 'NS',
    });
  }
  for (let p = 0; p < playoffs; p++) {
    out.push({
      sportmonksId: String(79000 + p),
      matchNumber: null,
      round: ['Qualifier 1', 'Eliminator', 'Qualifier 2', 'Final'][p] ?? 'Final',
      startingAt: new Date(Date.UTC(2027, 4, 1 + p, 14)).toISOString(),
      localTeamSmId: '1',
      visitorTeamSmId: '2',
      status: 'NS',
    });
  }
  return out;
}
