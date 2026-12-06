import { desc, eq } from 'drizzle-orm';
import { activityLog, type Db } from '@fc/db';
import type { Actor } from './actor';

export async function logActivity(
  tx: Db,
  leagueId: number,
  actor: Actor,
  kind: string,
  summary: string,
  data: Record<string, unknown> = {},
): Promise<void> {
  await tx.insert(activityLog).values({
    leagueId,
    actorEmail: actor.kind === 'member' ? actor.email : null,
    kind,
    summary,
    data,
  });
}

export async function listActivity(db: Db, leagueId: number, limit = 200) {
  return db
    .select()
    .from(activityLog)
    .where(eq(activityLog.leagueId, leagueId))
    .orderBy(desc(activityLog.at), desc(activityLog.id))
    .limit(limit);
}
