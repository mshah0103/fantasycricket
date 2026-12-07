import { and, asc, eq, ne } from 'drizzle-orm';
import { fixture, gameweek, league, type Db } from '@fc/db';
import {
  activeGameweeks, advanceGameweeks, applyFixturePoll, closeGameweek, currentSeason, ensureAllLineups, gameweeksToClose,
  getJob, importFixtures, recordJob, recordPollError, refreshWinProbabilities, runDailyTransactions, syncSquads, SYSTEM,
} from '@fc/league';
import { dailyRunDue, fixtureGroup, lastDailyRunTime } from '@fc/rules';
import {
  buildScoreCatalog, FIXTURE_INCLUDES, fetchSeasonSquads, findIplLeagueId, listIplSeasons, listSeasonFixtures, parseMatchNumber,
  paths, type ScoreCatalog, type SportmonksClient,
} from '@fc/sportmonks';
import { pollFromBody } from './poll';

const MIN = 60_000;

/** Is a fixture due a poll (spec §11)? Pre-match: from 60 min before start, every 5 min (every minute once past
 * its start). Live: every 30 s. Finished: every 10 min for 2 h. */
export function pollDue(
  f: { startingAt: string; status: string; finishedAt: string | null; lastPolledAt: string | null },
  now: Date,
): boolean {
  const t = now.getTime();
  const since = f.lastPolledAt ? t - new Date(f.lastPolledAt).getTime() : Infinity;
  const start = new Date(f.startingAt).getTime();
  switch (fixtureGroup(f.status)) {
    case 'pre':
      if (start - t > 60 * MIN) return false;
      return since >= (t >= start ? MIN : 5 * MIN);
    case 'live':
      return since >= 30_000;
    case 'finished':
      if (f.finishedAt && t - new Date(f.finishedAt).getTime() > 120 * MIN) return false;
      return since >= 10 * MIN;
  }
}

export interface WorkerDeps {
  db: Db;
  client: SportmonksClient;
  now?: () => Date;
  log?: (msg: string) => void;
  /** Monte Carlo runs (tests use fewer). */
  winProbRuns?: number;
}

/**
 * The worker (spec §11, §10.2): polls fixtures on schedule, keeps lineups and gameweek states current, recomputes
 * win probability, and runs the daily 03:00 ET job. One instance per deployment; every step is restart-safe
 * because points are always recomputed from the source.
 */
export class Worker {
  private catalog: ScoreCatalog | null = null;
  private lastLineups = 0;
  private lastWinProb = new Map<number, number>();
  private dirtyGameweeks = new Set<number>();
  private readonly now: () => Date;
  private readonly log: (msg: string) => void;

  constructor(private readonly deps: WorkerDeps) {
    this.now = deps.now ?? (() => new Date());
    this.log = deps.log ?? ((m) => console.log(`[worker] ${m}`));
  }

  private async season() {
    const [l] = await this.deps.db.select().from(league).orderBy(asc(league.id)).limit(1);
    return l ? currentSeason(this.deps.db, l.id) : null;
  }

  private async scoreCatalog(refresh = false): Promise<ScoreCatalog> {
    if (!this.catalog || refresh) {
      const { body } = await this.deps.client.get(paths.scores);
      this.catalog = buildScoreCatalog(body);
    }
    return this.catalog;
  }

  /** Fetches one fixture and applies it. Returns whether points changed. */
  async pollFixture(seasonId: number, smId: string): Promise<boolean> {
    try {
      const { body } = await this.deps.client.get(paths.fixture(smId), { include: FIXTURE_INCLUDES.join(',') });
      const poll = pollFromBody(body, await this.scoreCatalog());
      const r = await applyFixturePoll(this.deps.db, seasonId, poll, this.now());
      return r.changed;
    } catch (e) {
      const msg = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
      await recordPollError(this.deps.db, seasonId, smId, msg, this.now());
      this.log(`poll ${smId} failed: ${msg}`);
      return false;
    }
  }

  /** One cycle (every 30 s): daily run if due, due polls, state changes, lineups, win probability. */
  async cycle() {
    const s = await this.season();
    if (!s) return;
    const now = this.now();
    const daily = await getJob(this.deps.db, 'daily');
    // After a failed run, retry every 10 minutes rather than every cycle.
    const lastFailed = !!daily?.lastRunAt && daily.lastRunAt !== daily.lastOkAt;
    const retryOk = !lastFailed || now.getTime() - new Date(daily!.lastRunAt!).getTime() > 10 * MIN;
    if (dailyRunDue(daily?.lastOkAt ?? null, now) && retryOk) await this.daily();

    const nonFinal = await this.deps.db
      .select({ f: fixture, gwNumber: gameweek.number, gwId: gameweek.id })
      .from(fixture)
      .innerJoin(gameweek, eq(gameweek.id, fixture.gameweekId))
      .where(and(eq(fixture.seasonId, s.id), ne(gameweek.state, 'final'), eq(fixture.voided, false)));
    let polled = 0;
    for (const { f, gwId } of nonFinal) {
      if (!pollDue(f, now) && !f.repullRequestedAt) continue;
      polled++;
      if (await this.pollFixture(s.id, f.sportmonksId)) this.dirtyGameweeks.add(gwId);
    }
    await advanceGameweeks(this.deps.db, s.id, now);
    if (now.getTime() - this.lastLineups >= 2 * MIN) {
      await ensureAllLineups(this.deps.db, s.id, now);
      this.lastLineups = now.getTime();
    }
    for (const gwId of [...this.dirtyGameweeks]) {
      if (now.getTime() - (this.lastWinProb.get(gwId) ?? 0) < MIN) continue;
      await refreshWinProbabilities(this.deps.db, gwId, now, this.deps.winProbRuns);
      this.lastWinProb.set(gwId, now.getTime());
      this.dirtyGameweeks.delete(gwId);
    }
    await recordJob(this.deps.db, 'cycle', true, { polled }, undefined, now);
  }

  /**
   * The daily 03:00 ET run (spec §10.2 order): sync fixtures and squads, then close the gameweeks that are due
   * (after a final re-pull of each of their fixtures). Then queued drops, trades and waivers.
   */
  async daily() {
    const s = await this.season();
    if (!s) return;
    const db = this.deps.db;
    const started = this.now();
    const detail: Record<string, unknown> = {};
    try {
      await this.scoreCatalog(true);
      const seasons = await listIplSeasons(this.deps.client, await findIplLeagueId(this.deps.client));
      const sm = seasons.find((x) => x.year === s.year);
      if (sm) {
        const listings = await listSeasonFixtures(this.deps.client, sm.seasonId);
        const r = await importFixtures(
          db,
          SYSTEM,
          s.id,
          listings.map((f) => ({
            sportmonksId: f.fixtureId,
            matchNumber: parseMatchNumber(f.round),
            round: f.round,
            startingAt: f.startingAt,
            localTeamSmId: f.localTeamId,
            visitorTeamSmId: f.visitorTeamId,
            status: f.status,
          })),
        );
        detail.fixtures = { added: r.added, updated: r.updated, moved: r.moved.length };
        const { squads } = await fetchSeasonSquads(this.deps.client, s.year, { now: started });
        detail.squads = await syncSquads(db, SYSTEM, s.id, squads, started);
      } else {
        detail.fixtures = 'no Sportmonks season yet';
      }
      await advanceGameweeks(db, s.id, this.now());

      const closed: number[] = [];
      for (const g of await gameweeksToClose(db, s.id, lastDailyRunTime(started))) {
        const fxs = await db.select().from(fixture).where(eq(fixture.gameweekId, g.id));
        for (const f of fxs) if (!f.voided) await this.pollFixture(s.id, f.sportmonksId);
        await closeGameweek(db, SYSTEM, g.id, this.now());
        closed.push(g.number);
      }
      detail.closed = closed;
      detail.transactions = await runDailyTransactions(db, s.id, lastDailyRunTime(started), this.now());

      await ensureAllLineups(db, s.id, this.now());
      for (const g of await activeGameweeks(db, s.id)) await refreshWinProbabilities(db, g.id, this.now(), this.deps.winProbRuns);
      await recordJob(db, 'daily', true, detail, undefined, started);
      this.log(`daily run done: ${JSON.stringify(detail)}`);
    } catch (e) {
      const msg = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
      await recordJob(db, 'daily', false, detail, msg, started);
      this.log(`daily run failed: ${msg}`);
    }
  }
}
