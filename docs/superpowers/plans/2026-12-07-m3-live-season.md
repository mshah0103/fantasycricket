# Cricket Fantasy MVP — Plan 4 of 6: M3 Live Season

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The season runs on its own (spec §7.4, §10.2, §11, §12.4, §15 M3):
- per-gameweek lineups with per-player locks and swaps
- a worker that polls Sportmonks on schedule, scores provisional points, and runs the daily 03:00 ET job
- matchup scoring, gameweek close (with a re-pull), commissioner close-early and reopen, standings
- gameweek projections and Monte Carlo win probability
- My team, Matchups, matchup detail and Standings pages that refresh every minute while a gameweek is live

**Builds on:** M1a, M1b, M2. Same Global Constraints.

## Design

- **`@fc/rules`:**
  - `lineup.ts`: slots WK 1, BAT 2 (WK eligible), ALL 1, BWL 2, FLEX 2, bench 4; `validateLineup`, `movePlayer` (a swap; both players unlocked), `placeNewPlayer` (bench first), `autoLineup` (best projection first).
  - `live.ts`: a fixture locks at `starting_at`, or earlier if a poll saw it live; postponed-before-start never locks. A player locks at his franchise's first fixture of the gameweek; no fixture, no lock. `gameweekPhase` moves upcoming → live → awaiting close. The 03:00 America/New_York clock is DST-aware (`lastDailyRunTime`, `dailyRunDue`). Sportmonks statuses are grouped here too (a test checks they match `@fc/sportmonks`).
  - `standings.ts`: win % (tie = half), then PF, then head-to-head within the tied group, then a manual order.
- **Persistence (`0003_live_season`):** `lineup_entry` (gameweek, team, player, slot, index; `forced_lock_at`), `job_run` (worker health). `fixture` gains `live_at`, `finished_at`, poll bookkeeping, `xi` (playing XI + named substitutes), `progress` (share of balls bowled), `voided`, `flags`. `matchup` gains settled points and the latest win probability. `gameweek` gains `closed_at`, `reopened_at`.
- **Lineups:** a gameweek's lineup is created when that gameweek becomes active (the first gameweek, or once the previous one is live) as a copy of the previous lineup; the first is filled by projection. Lineups follow the roster: departed players leave; new players go to the bench. **(my call)** A player who joins after his franchise's fixture started is locked and scores nothing that gameweek, even if the bench is full and he lands in an open starting slot. Managers move their own players; the commissioner can move anyone's (logged as a forced move).
- **Worker (`apps/worker`):** a 30-second cycle. Polls follow spec §11 (pre-match every 5 min from 60 min out, every minute once past the start, live every 30 s, finished every 10 min for 2 h). Each poll is archived raw, normalized and scored with the M0 pipeline, and applied: provisional `player_match` rows (`final = false`), fixture status/XI/progress, gameweek state. A fixture postponed once its gameweek is live is voided and scores nothing. Win probability is recomputed when a gameweek's points change, at most once a minute.
- **Daily run (03:00 ET):** fixtures re-import, squad sync, then for each gameweek awaiting close whose fixtures all finished before that 03:00: re-pull every fixture, freeze points, settle matchups. **(my call)** A catch-up run after downtime never closes a gameweek whose last fixture finished after that day's 03:00. A failed run retries every 10 minutes. M4 adds queued drops, trades and waivers after the close.
- **Win probability:** 10,000 runs, seeded by matchup id. Banked starter points + each scoring starter's remaining fixtures: plays with his chance (1/0 once the XI is out; a named substitute keeps his pre-toss chance), draws from his recency-weighted past scores, blended with his position's scores below 10 matches, scaled by the share of a live match still to play. A tie counts half to each side in the stored home probability.
- **Close and reopen:** the commissioner can close any non-final gameweek early (logged as early) and reopen a final one with a required reason (logged, unsettles its matchups until it closes again).

## Tasks

1. `@fc/rules` lineup, live and standings modules with tests (locks, phases, DST).
2. `@fc/projections` `winprob.ts` with the spec's sanity tests (100/0 with nothing left, ~50/50 for identical lineups, same seed same result).
3. Schema + `@fc/league` `lineups.ts`, `live.ts`, `matchups.ts` with PGlite tests: auto lineup, copy forward, swaps and permissions, lock timing incl. an early live poll, late additions, starters-only scoring, corrections, postponement voiding, close, reopen, close early, standings, scoreboard.
4. `@fc/sportmonks` `fetchSeasonSquads` (shared by the CLI and the worker).
5. `apps/worker`: `pollFromBody`, `pollDue`, `Worker.cycle` and `Worker.daily`, tested end to end against a fake Sportmonks serving the recorded IPL 2025 M63 scorecard.
6. Pages: My team (lineup, locks, XI badges, projections, move picker), Matchups (scoreboard + win bars), matchup detail, Standings; Commish close/reopen.
7. Docker `worker` target and compose service; `docs/deploy.md`.

## Done when

- `pnpm test`, `pnpm typecheck`, `pnpm --filter web build` pass.
- On the server with the token set, the worker records a Big Bash or IPL fixture end to end: lineups appear before the toss, points update while live, the gameweek closes at the next 03:00 ET run.
