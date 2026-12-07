# Cricket Fantasy MVP — Plan 2b of 6: M1b Players, Rankings and Projections

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Everything draft prep needs (spec §15 M1, second half):
- the player directory (names, Sportmonks positions, photos) and franchises, built from the raw archive
- the season player pool synced from IPL squads, with commissioner position overrides, manual adds, deactivation and linking
- all scored IPL history (2008–2026) in Postgres
- player pages with a Sleeper-style game log (expandable breakdowns) and season history
- positional rankings for any season
- `@fc/projections`: per-match, rest-of-season and range projections, plus the backtest gate

**Builds on:** M1a (schema, services pattern, web shell). Same Global Constraints.

## Builder's calls

- **Directory source:** fixture `lineup` resources (name, position, photo) and squad bodies, newest wins, with an older position or photo kept when the newer source has none. `balls[].team` gives franchise names and codes. Written by `sm:build-players` to `data/history/players.json` and `teams.json`.
- **History storage:** one `player_match` row per player and fixture, holding the normalized stats, the score components and flags as JSON, the total in half-points and the rules version. Unique on (player, fixture), so a reload replaces rows. M3's live scoring writes the same table with `final = false` until close.
- **Cricsheet-only players** (2008–2012, unlinked) are players keyed by their `cs:` id, named from `cricsheet-unresolved.json`. They have no position, so they are Unclassified in rankings (spec §12.2).
- **Projection model:** exponential decay by match (half-life in matches) and shrinkage toward the position mean (k pseudo-matches). The backtest tunes both on 2021–2023 and evaluates on 2024–2026, so the evaluation years are out of sample. Defaults are `half-life 20, shrink 4` until the real backtest runs.
- **Chance of playing:** the share of his latest franchise's last 5 matches in his latest season with data (spec §12.4 fallback to last season). No history: 0.5 (`NEW_PLAYER_CHANCE`, revisit after the backtest).
- **Remaining fixtures:** league fixtures not yet started for his franchise; 14 before the season's fixtures are imported.
- **Ranking ties:** competition ranking ("1, 2, 2, 4"). Points-per-match ranks need 4+ matches.
- **Owner column:** "Free agent" for everyone until M2 creates rosters.

## Tasks

### Task 1: Directory and position mapping
- `@fc/sportmonks` `players.ts`: `directoryFromFixture`, `parseSquad`, `mergePlayer`, `buildDirectory` + CLI `sm:build-players`. Tests on the real m64 fixture.
- `@fc/rules` `mapPosition` (spec §7.2's eight labels → four).

### Task 2: `@fc/projections`
- `perMatchProjection`, `recencyWeights`, `weightedPercentile`, `projectionRange`, `chanceOfPlaying`.
- `backtest(rows, evalYears, params)` walks fixtures in time order; all of a fixture's rows are predicted before any is added. Baseline: season-to-date, else previous season, else position mean. `tune` grid-searches.
- CLI `proj:backtest [--write docs/projections-backtest.md]`: reads `data/history`, exits non-zero if the model doesn't beat the baseline (the spec's ship gate).

### Task 3: Schema and services
- Migration `0001_players`: `franchise`, `player`, `season_player`, `player_match`, enum `player_position`.
- `@fc/league` `players.ts`: `loadHistory`, `syncSquads` (new players get `first_seen_at` for M4's waiver clock; leavers are marked "not in squad"; overrides and manual players untouched), `setPlayerPosition`, `addPlayerManually`, `setPlayerActive`, `linkPlayer` (merges a synced duplicate into the manual player). All commissioner-only and logged.
- Queries: `seasonRankings`, `rankByPosition`, `projectSeasonPool`, `listSeasonPool`, `getPlayerPage`, `matchLine`.
- CLIs: `league:load-history`, `league:sync-squads --year 2027`.

### Task 4: Pages
- `/players` (pool: search, position filter, sort by projection / last season / name), `/players/[id]` (header with positional rank and projection, game log by season with expandable breakdown and data flags, history with career row, commissioner tools), `/rankings` (position and season filters, total or per-match sort). Commissioner page gets "Add player".

## Run on the Mac (needs the archive)

```sh
pnpm sm:build-players
pnpm proj:backtest --write docs/projections-backtest.md   # must PASS; update DEFAULT_PARAMS to the best params it prints
pnpm league:load-history
pnpm league:sync-squads --year 2027                       # after the 16 Dec auction
```

## Done when

- `pnpm test`, `pnpm typecheck`, `pnpm --filter web build` pass.
- The backtest report is committed and passes.
- Player pages show 2008–2026 game logs with breakdowns; rankings work for every season.
