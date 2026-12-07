# Cricket Fantasy MVP — Plan 3 of 6: M2 Auction Draft

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The live auction draft room (spec §8, §13 auction tools, §15 M2), ready for a dry run among friends:
- a server-authoritative auction with nomination rotation, bid clock, auto-nomination, and commissioner pause/resume, timers, undo and edit
- rosters, written as players are sold
- the realtime server that owns the clock and shares the web app's sessions
- a draft room with draft-prep info (position, franchise, last season's points and positional rank, season projection, player page links)

**Builds on:** M1a, M1b. Same Global Constraints.

## Design

- **`@fc/rules` `auction.ts`** is a pure state machine: `createAuction`, `start`, `nominate`, `bid`, `tick`, `pause`, `resume`, `setTimers`, `undoLastSale`, `editSale`, `maxBid`. Money is whole millions; times are passed in, so tests control the clock.
  - Max bid = remaining budget − 1M × (open spots − 1). The nominator holds the opening bid. Every bid resets the bid clock.
  - A nomination timeout auto-nominates, at 1M, the available player with the most fantasy points last season (the server supplies the pick). With nobody left to pick, the auction pauses.
  - After a sale, the next team in the order nominates, skipping full rosters; when every roster is full the draft is complete.
  - Pause stores the remaining clock; resume restores it with at least 5 seconds **(my call)**, so a resume never sells a player instantly.
  - Timer changes apply from the next clock reset **(my call)**.
  - Undo is allowed between lots; the undone lot's nominator nominates again **(my call)**. Edit keeps budgets and roster sizes legal.
- **Persistence (`0002_auction_rosters`):** `auction` (state JSON + version, one row a season), `auction_event` (every accepted command, written before broadcast), `roster` (active until `dropped_at`; a partial unique index keeps a player on one active roster). Draft sales are mirrored into `roster` rows (`acquired_via = 'draft'`, price kept). `season` gains `draft_at`, `draft_completed_at` (M4's "12 hours after the draft" waiver clock) and `waiver_tiebreak` (spec §9's random pre-results order, fixed at draft setup).
- **Concurrency:** `auctionCommand` locks the auction row (`SELECT … FOR UPDATE`) for the transaction, and the realtime server also runs commands and ticks one at a time, so two simultaneous bids can never both win.
- **Realtime server (`apps/realtime`):** `ws` on `/ws`. The Better Auth session cookie is looked up in the shared `session` table and membership re-checked. It ticks every active room four times a second, broadcasts the full state after every change (clients that reconnect get it immediately), and pings every 25 s for Cloudflare. On startup it pauses any running auction **(my call)**, so downtime can't sell players; the commissioner resumes.
- **Routing:** the tunnel sends `<subdomain>/ws` to `realtime:3001` and everything else to `web:3000`, so cookies are first-party. `REALTIME_PUBLIC_URL` overrides this for LAN or local use.

## Tasks

1. `@fc/rules` auction state machine with tests: order, clock reset, deadline sale, max bid, auto-nomination, full-roster skip and completion, double-sale guard, pause/resume, timers, undo, edit.
2. Schema and `@fc/league` `auction.ts`: `setupAuction` (seeded order + waiver tie-break, draft time, timers; commissioner; redo-able until start), `auctionCommand`, `auctionTick`, `pauseIfRunning`, `auctionTeams`, `seasonOwners`. Activity log: draft setup, start, every sale, every commissioner action, completion. Tests include simultaneous equal bids and a full 144-lot draft.
3. `apps/realtime` with cookie auth and command validation tests.
4. Draft room page, Commish "Auction draft" setup card, owner column in Players and Rankings.
5. Docker `realtime` target and compose service; tunnel routing in `docs/deploy.md`.

## Done when

- `pnpm test`, `pnpm typecheck`, `pnpm --filter web build` pass.
- A dry-run draft among friends completes through the tunnel, including a pause/resume, an undo and an edit.
