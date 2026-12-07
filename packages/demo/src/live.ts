import { asc, eq } from 'drizzle-orm';
import { fixture, franchise, gameweek, league, type Db } from '@fc/db';
import { applyFixturePoll, closeGameweek, currentSeason, ensureAllLineups, recordJob, refreshWinProbabilities, SYSTEM } from '@fc/league';
import { fixtureGroup } from '@fc/rules';
import { scoreline } from './sim';
import { fixtureMatch, pollAfter, seasonSquads } from './world';

export interface LiveOptions {
  /** Seconds per delivery (must match the seed's). */
  ballSeconds: number;
  /** Pause between one match finishing and the next starting. */
  breakSeconds: number;
  winProbRuns?: number;
  log?: (msg: string) => void;
}

/**
 * Stands in for the worker in the demo (no Sportmonks): plays the current gameweek's matches one after another,
 * one delivery every `ballSeconds`, through the same `applyFixturePoll` the real worker uses. When the last match
 * of a gameweek finishes it closes it, as the daily run would, and moves on to the next.
 *
 * Stateless between ticks: the match in progress is replayed from its fixture id and start time, so a restart
 * picks up where it was.
 */
export class DemoLive {
  private lastWinProb = 0;
  private lastLineups = 0;
  private readonly log: (msg: string) => void;
  private lastLogAt = 0;

  constructor(
    private readonly db: Db,
    private readonly opts: LiveOptions,
  ) {
    this.log = opts.log ?? (() => {});
  }

  async tick(now: Date = new Date()): Promise<void> {
    const db = this.db;
    const [l] = await db.select().from(league).orderBy(asc(league.id)).limit(1);
    const s = l ? await currentSeason(db, l.id) : null;
    if (!s) return;
    const gws = await db.select().from(gameweek).where(eq(gameweek.seasonId, s.id)).orderBy(asc(gameweek.number));
    const gw = gws.find((g) => g.state !== 'final');
    if (!gw) return;
    const fxs = await db.select().from(fixture).where(eq(fixture.gameweekId, gw.id)).orderBy(asc(fixture.matchNumber));
    const ballMs = this.opts.ballSeconds * 1000;
    const squads = await seasonSquads(db, s.id);
    const codes = new Map((await db.select().from(franchise)).map((f) => [f.smTeamId, f.code ?? f.name]));

    const live = fxs.find((f) => fixtureGroup(f.status) === 'live' && !f.voided);
    if (live) {
      const m = fixtureMatch(live, squads);
      const k = Math.min(m.deliveries.length, Math.max(1, Math.floor((now.getTime() - new Date(live.startingAt).getTime()) / ballMs)));
      const { changed } = await applyFixturePoll(db, s.id, pollAfter(m, k, live.startingAt), now);
      const line = `GW${gw.number} ${live.round}: ${scoreline(m, k, codes)}${k >= m.deliveries.length ? ' (finished)' : ''}`;
      // A scoreboard line a minute, and the result.
      if (k >= m.deliveries.length || now.getTime() - this.lastLogAt >= 60_000) {
        this.log(line);
        this.lastLogAt = now.getTime();
      }
      if (changed && now.getTime() - this.lastWinProb > 20_000) {
        await refreshWinProbabilities(db, gw.id, now, this.opts.winProbRuns);
        this.lastWinProb = now.getTime();
      }
    } else {
      const lastFinish = Math.max(0, ...fxs.map((f) => (f.finishedAt ? new Date(f.finishedAt).getTime() : 0)));
      const rested = now.getTime() - lastFinish >= this.opts.breakSeconds * 1000;
      const next = fxs.find((f) => fixtureGroup(f.status) === 'pre');
      if (rested && next) {
        // Kick the next match off now, whatever its scheduled time.
        await db.update(fixture).set({ startingAt: now.toISOString(), liveAt: null }).where(eq(fixture.id, next.id));
        const m = fixtureMatch(next, squads);
        await applyFixturePoll(db, s.id, pollAfter(m, 1, now.toISOString()), now);
        await refreshWinProbabilities(db, gw.id, now, this.opts.winProbRuns);
        this.lastWinProb = now.getTime();
        this.log(`GW${gw.number} ${next.round} started`);
      } else if (rested && !next) {
        const [fresh] = await db.select().from(gameweek).where(eq(gameweek.id, gw.id));
        if (fresh?.state === 'awaiting_close') {
          await closeGameweek(db, SYSTEM, gw.id, now);
          await ensureAllLineups(db, s.id, now);
          this.lastLineups = now.getTime();
          this.log(`GW${gw.number} closed`);
        }
      }
    }
    if (now.getTime() - this.lastLineups >= 120_000) {
      await ensureAllLineups(db, s.id, now);
      this.lastLineups = now.getTime();
    }
    await recordJob(db, 'cycle', true, { demo: true }, undefined, now);
  }
}
