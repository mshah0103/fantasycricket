# fantasycricket

Private IPL cricket fantasy league. TypeScript pnpm monorepo.

- `packages/scoring` (`@fc/scoring`): scoring contract and pure scoring functions.
- `packages/sportmonks` (`@fc/sportmonks`): Sportmonks Cricket client, raw archive, normalizer, history build, match-day recorder and the verification report.
- `packages/cricsheet` (`@fc/cricsheet`): one-time Cricsheet import for the IPL seasons Sportmonks lacks (2008–2012).
- `packages/rules` (`@fc/rules`): pure league rules (seeded round robin, gameweek windows; later locks, FAAB, trades, standings).
- `packages/db` (`@fc/db`): Drizzle schema and migrations; PGlite for tests.
- `packages/league` (`@fc/league`): league services (setup, fixtures and gameweeks, schedule, activity log) and the `league:*` CLIs.
- `packages/demo` (`@fc/demo`): the local demo: invented players, a T20 match simulator, the league seed and the live-match stand-in for the worker.
- `apps/web`: the Next.js app (invite-only email + password sign-in with optional two-factor via Better Auth, league pages, commissioner tools).

Deployment on Unraid: [docs/deploy.md](docs/deploy.md).

## Try the demo

A complete league with made-up data runs on your computer with one command. It needs Docker (Docker Desktop on a Mac) and nothing else: no `.env`, Sportmonks token, Cloudflare tunnel or real accounts.

```
docker compose -f docker-compose.demo.yml up --build     # or: pnpm demo
```

The first build takes a few minutes. When the league is ready the logins are printed in the terminal (and shown on the sign-in page). Open http://localhost:3000 (use `localhost`, not `127.0.0.1`) and sign in as `commish@example.com`, or any of the eleven managers, with the password `cricket-demo-password`.

What's in it:

- 10 invented franchises and 180 invented players (no real names or Sportmonks data), with a season of simulated history for player pages, rankings and projections.
- 12 teams, a finished auction draft (every bid in the activity feed), and a published schedule.
- GW1–GW3 played and closed, with settled matchups and standings.
- GW4 live: a match is played ball by ball (one delivery every 4 seconds), so you can watch points and win probability move on Matchups. When it ends the next one starts, and when a gameweek's last match ends it is closed and the next begins, as on the real server.
- A trade offer waiting for the commissioner's team.

Stop with Ctrl+C, then `docker compose -f docker-compose.demo.yml down` (or `pnpm demo:down`). The database lives in memory, so every start builds a fresh league with dates around today.

It's kept apart from the real deployment: its own Compose project (`fantasycricket-demo`), its own in-memory database, throwaway secrets, ports bound to this computer only, and none of the real deployment's `.env` settings reach it. Set `FC_DEMO_PORT` / `FC_DEMO_REALTIME_PORT` if 3000 or 3001 is taken, and `DEMO_BALL_SECONDS` to speed the live match up or slow it down. The seed refuses to run unless `FC_DEMO=1`, because it wipes the database it's pointed at. The code is in `packages/demo` (`@fc/demo`).

## Development

```
pnpm install
pnpm test        # includes database tests on in-process Postgres (PGlite); no server needed
pnpm typecheck
pnpm --filter web build
```

## Configuration

Put a `.env` file at the repo root (it is git-ignored; never commit it):

```
SPORTMONKS_API_TOKEN=...
FC_DATA_DIR=data
```

- `SPORTMONKS_API_TOKEN`: needed by the commands that call Sportmonks (`sm:list-fixtures`, `sm:pull-history`, `sm:pull-squads`, `sm:record`). The others read local files only.
- `FC_DATA_DIR` (optional, default `data`, relative to the repo root): the raw archive, recordings, Cricsheet files and history output. It is git-ignored.

Every `sm:*` and `cs:*` command runs from the repo root, e.g. `pnpm sm:gates`. A relative `--write` or `--dir` path is relative to the repo root.

## Match days

1. Find the fixture: `pnpm sm:list-fixtures --league "Big Bash League" --season 2026`.
2. Record it: `pnpm sm:record --fixture <id>`, started more than 60 minutes before the start. It polls until 2 hours after the match finishes (and gives up 12 hours after the start if it never does).
3. Afterwards, update the report: `pnpm sm:gates --write docs/sportmonks-verification.md`. The hand-written part below `<!-- END GENERATED -->` is kept.
4. Re-running `pnpm sm:record --fixture <id>` after its window does one more fetch and stops; gate 7 uses it to look for post-match corrections.

After the IPL auction: `pnpm sm:pull-squads --year 2027` (team ids come from the most recent season with fixtures until 2027 has its own; `--teams <id,id,...>` overrides), then `pnpm sm:gates --write docs/sportmonks-verification.md` for gate 8.

Spec and plans live under `docs/superpowers/`.
