import { and, asc, eq, inArray } from 'drizzle-orm';
import { fixture, gameweek, season, type Db } from '@fc/db';
import { buildGameweeks, gameweekForStart } from '@fc/rules';
import { LeagueError, requireCommissioner, type Actor } from './actor';
import { logActivity } from './activity';
import { getSeason } from './season';
import { inTx } from './tx';

/** One fixture from the data source. `matchNumber` null = playoff or unknown. */
export interface FixtureInput {
  sportmonksId: string;
  matchNumber: number | null;
  round: string | null;
  startingAt: string;
  localTeamSmId: string;
  visitorTeamSmId: string;
  status: string;
}

export interface ImportResult {
  added: number;
  updated: number;
  unchanged: number;
  moved: { sportmonksId: string; from: number | null; to: number | null }[];
}

const iso = (s: string) => new Date(s).toISOString();

/**
 * Upserts a season's fixtures (spec §6, §5.8, §11):
 * - A new league-stage fixture joins the gameweek whose window contains its start, unless that gameweek is final.
 * - A known fixture whose start moved, while its gameweek is still upcoming and the commissioner has not
 *   overridden it, follows its new date into the containing window (or none, past the last window). Logged.
 * - Fixtures in a gameweek that is already live keep their gameweek here; postponement is M3's job.
 */
export async function importFixtures(db: Db, actor: Actor, seasonId: number, inputs: FixtureInput[]): Promise<ImportResult> {
  const s = await getSeason(db, seasonId);
  requireCommissioner(actor, s.leagueId);
  return inTx(db, async (tx) => {
    const gws = await tx.select().from(gameweek).where(eq(gameweek.seasonId, seasonId));
    const gwById = new Map(gws.map((g) => [g.id, g]));
    const gwByNumber = new Map(gws.map((g) => [g.number, g]));
    const existing = new Map(
      (await tx.select().from(fixture).where(eq(fixture.seasonId, seasonId))).map((f) => [f.sportmonksId, f]),
    );
    const result: ImportResult = { added: 0, updated: 0, unchanged: 0, moved: [] };

    for (const input of inputs) {
      const startingAt = iso(input.startingAt);
      const fields = {
        matchNumber: input.matchNumber,
        round: input.round,
        startingAt,
        localTeamSmId: input.localTeamSmId,
        visitorTeamSmId: input.visitorTeamSmId,
        status: input.status,
      };
      const old = existing.get(input.sportmonksId);
      if (!old) {
        let gameweekId: number | null = null;
        if (input.matchNumber !== null) {
          const n = gameweekForStart(gws, startingAt);
          const target = n === null ? undefined : gwByNumber.get(n);
          if (target && target.state !== 'final') gameweekId = target.id;
        }
        await tx.insert(fixture).values({ seasonId, sportmonksId: input.sportmonksId, ...fields, gameweekId });
        result.added++;
        continue;
      }

      const same =
        old.matchNumber === fields.matchNumber &&
        old.round === fields.round &&
        iso(old.startingAt) === startingAt &&
        old.localTeamSmId === fields.localTeamSmId &&
        old.visitorTeamSmId === fields.visitorTeamSmId &&
        old.status === fields.status;
      if (same) {
        result.unchanged++;
        continue;
      }

      let gameweekId = old.gameweekId;
      const current = old.gameweekId === null ? null : gwById.get(old.gameweekId)!;
      const startMoved = iso(old.startingAt) !== startingAt;
      if (startMoved && !old.gameweekOverridden && input.matchNumber !== null && gws.length > 0 &&
          (current === null || current.state === 'upcoming')) {
        const n = gameweekForStart(gws, startingAt);
        const target = n === null ? null : gwByNumber.get(n)!;
        if (target === null || target.state === 'upcoming') {
          const to = target?.id ?? null;
          if (to !== old.gameweekId) {
            gameweekId = to;
            const move = { sportmonksId: input.sportmonksId, from: current?.number ?? null, to: target?.number ?? null };
            result.moved.push(move);
            await logActivity(
              tx,
              s.leagueId,
              actor,
              'fixture_moved',
              `${input.round ?? `Fixture ${input.sportmonksId}`} moved to ${startingAt.slice(0, 10)}: ` +
                `${move.from === null ? 'no gameweek' : `GW${move.from}`} → ${move.to === null ? 'no gameweek' : `GW${move.to}`}`,
              { ...move, startingAt },
            );
          }
        }
      }
      await tx.update(fixture).set({ ...fields, gameweekId }).where(eq(fixture.id, old.id));
      result.updated++;
    }

    await logActivity(
      tx,
      s.leagueId,
      actor,
      'fixtures_imported',
      `Fixture import: ${result.added} added, ${result.updated} updated, ${result.moved.length} moved`,
      { added: result.added, updated: result.updated, unchanged: result.unchanged, moved: result.moved.length },
    );
    return result;
  });
}

/**
 * (Re)builds the season's gameweeks from its league-stage fixtures (spec §6). Allowed only while every
 * gameweek is upcoming. Replaces all assignments and clears commissioner overrides.
 */
export async function buildSeasonGameweeks(db: Db, actor: Actor, seasonId: number) {
  const s = await getSeason(db, seasonId);
  requireCommissioner(actor, s.leagueId);
  return inTx(db, async (tx) => {
    const gws = await tx.select().from(gameweek).where(eq(gameweek.seasonId, seasonId));
    if (gws.some((g) => g.state !== 'upcoming')) {
      throw new LeagueError('Gameweeks can only be rebuilt before the first one goes live');
    }
    const fxs = await tx.select().from(fixture).where(eq(fixture.seasonId, seasonId));
    const windows = buildGameweeks(
      fxs.map((f) => ({ fixtureId: String(f.id), matchNumber: f.matchNumber, startingAt: f.startingAt })),
      s.fixturesPerGameweek,
    );
    if (windows.length === 0) throw new LeagueError('No league-stage fixtures to build gameweeks from');

    await tx.update(fixture).set({ gameweekId: null, gameweekOverridden: false }).where(eq(fixture.seasonId, seasonId));
    await tx.delete(gameweek).where(eq(gameweek.seasonId, seasonId));
    for (const w of windows) {
      const [g] = await tx
        .insert(gameweek)
        .values({ seasonId, number: w.number, windowStart: w.windowStart, windowEnd: w.windowEnd })
        .returning();
      await tx
        .update(fixture)
        .set({ gameweekId: g!.id })
        .where(inArray(fixture.id, w.fixtureIds.map(Number)));
    }
    await logActivity(
      tx,
      s.leagueId,
      actor,
      'gameweeks_built',
      `Built ${windows.length} gameweeks from ${windows.reduce((n, w) => n + w.fixtureIds.length, 0)} league fixtures`,
      { count: windows.length, fixturesPerGameweek: s.fixturesPerGameweek },
    );
    return windows.length;
  });
}

/** Commissioner override (spec §6): move a fixture to another gameweek (or none) while both are upcoming. */
export async function reassignFixture(db: Db, actor: Actor, fixtureId: number, gameweekNumber: number | null) {
  return inTx(db, async (tx) => {
    const [row] = await tx
      .select({ f: fixture, leagueId: season.leagueId })
      .from(fixture)
      .innerJoin(season, eq(fixture.seasonId, season.id))
      .where(eq(fixture.id, fixtureId));
    if (!row) throw new LeagueError(`No fixture ${fixtureId}`);
    requireCommissioner(actor, row.leagueId);
    const f = row.f;
    const current = f.gameweekId === null ? null : (await tx.select().from(gameweek).where(eq(gameweek.id, f.gameweekId)))[0]!;
    if (current && current.state !== 'upcoming') throw new LeagueError(`GW${current.number} is already ${current.state}`);
    let target: typeof current = null;
    if (gameweekNumber !== null) {
      [target = null] = await tx
        .select()
        .from(gameweek)
        .where(and(eq(gameweek.seasonId, f.seasonId), eq(gameweek.number, gameweekNumber)));
      if (!target) throw new LeagueError(`No GW${gameweekNumber}`);
      if (target.state !== 'upcoming') throw new LeagueError(`GW${target.number} is already ${target.state}`);
    }
    await tx.update(fixture).set({ gameweekId: target?.id ?? null, gameweekOverridden: true }).where(eq(fixture.id, f.id));
    const label = (g: typeof current) => (g ? `GW${g.number}` : 'no gameweek');
    await logActivity(
      tx,
      row.leagueId,
      actor,
      'fixture_reassigned',
      `${f.round ?? `Fixture ${f.sportmonksId}`}: ${label(current)} → ${label(target)}`,
      { fixtureId: f.id, sportmonksId: f.sportmonksId, from: current?.number ?? null, to: target?.number ?? null },
    );
  });
}

export async function listSeasonFixtures(db: Db, seasonId: number) {
  return db.select().from(fixture).where(eq(fixture.seasonId, seasonId)).orderBy(asc(fixture.startingAt), asc(fixture.id));
}
