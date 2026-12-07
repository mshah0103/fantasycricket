# Cricket Fantasy MVP — Plan 5 of 6: M4 Transactions and Commissioner Tools

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Everything a manager and the commissioner do between matches (spec §7.4, §9, §10.1, §11 health, §13, §15 M4):
- FAAB waivers (blind claims, daily processing) and instant free-agent adds
- drops, with locked players' drops queued until their gameweeks close
- trades with FAAB, drops, a deadline, commissioner (or co-commissioner) veto, processed in the daily run
- commissioner stat corrections, force add/drop, fixture postpone/unpostpone and re-pull
- a commissioner health page

**Builds on:** M1a–M3. Same Global Constraints.

## Design

- **Schema (`0004_transactions`):** `team.faab` (100), `roster.drop_queued_at`, `fixture.repull_requested_at`, `waiver_claim`, `trade` (players and drops as JSON, FAAB each way, status), `stat_correction` (one row per player, fixture and field).
- **Availability is computed, not stored.** A player not on a roster is on waivers until the first 03:00 ET run at least 12 hours after the latest of: the draft ending, his first appearance in the pool, his last drop taking effect. After that he is a free agent. Before the draft ends, nobody can be added.
- **Locks** for transactions = locked in any gameweek that isn't final (time-based, so a gameweek still marked upcoming counts once its first fixture starts).
- **Free agency:** instant, a full roster names an unlocked drop. A player added after his fixture started lands on the bench locked (M3).
- **Drops:** unlocked → immediate (he goes on waivers); locked → queued, cancellable; a queued player can't be traded or named as a drop.
- **Waivers:** claims (bid ≥ 0 ≤ FAAB, optional drop) are private; re-submitting updates the bid. In the daily run, claims whose player has cleared waivers by that run are processed by bid, then waiver priority (lower win %, lower PF; before results, the draft-time random order), then age. Each is revalidated: still unowned, FAAB, roster room or a valid unlocked drop.
- **Trades:** any players plus FAAB either way; the proposer names drops if needed, the receiver names drops on accepting. Validated on propose, accept and processing (rosters, queued drops, other pending trades, FAAB, 12-player limit). Accept before GW9's first fixture locks. Processes at the first daily run ≥12 h after acceptance with no player locked; otherwise waits. Veto: the commissioner, or the co-commissioner when the commissioner's team is involved, with a reason.
- **Daily run order (spec §10.2):** close gameweeks → queued drops → trades → waivers (`runDailyTransactions`, called by the worker).
- **Stat corrections:** override one regulation field (batting, bowling or fielding count) over the source stats and rescore; they survive later polls; on a final gameweek it's one action: reopen, rescore, close (re-settle). A correction can create a row for a player missing from the scorecard (e.g. a substitute fielder). Shown in the breakdown as `commissioner_correction`.
- **Pages:** player page "Roster" card (add, claim, drop) and commissioner "Stat correction" card; Players "Available" filter and waiver status; Moves (FAAB, claims, queued drops, trades, propose); Commish trades (veto) and rosters (force add/drop); co-commissioner veto on Moves; Health (worker cycle and daily run, data flags highlighted before a close, fixture polls with re-pull and postpone).
- `@fc/scoring` imports became extensionless so the web app's bundler can include the scoring engine (corrections rescore in a server action).

## Tasks

1. `@fc/rules` `waivers.ts`: `waiverClearsAt`, `waiverPriority`, `orderClaims`, `tradeEarliestRun`, with tests.
2. Schema + `@fc/league` `transactions.ts` and `corrections.ts` with PGlite tests: FA add with drop, waiver clock, queued drop through a close, claim ordering and FAAB, trade lifecycle and FAAB, drops past 12, lock wait, veto rules, corrections across polls and on a final gameweek, force add/drop.
3. Worker: re-pull requests, `runDailyTransactions` after closes.
4. Pages listed above.

## Done when

- `pnpm test`, `pnpm typecheck`, `pnpm --filter web build` pass.
- A claim, an add, a trade and a correction go through on the server across a daily run.
