# Deploying on Unraid

The app runs as Docker Compose services (spec §14): `postgres`, `migrate` (runs once per start), `web`, `realtime` (the auction draft room), `worker` (live scoring and the daily 03:00 ET run), and `cloudflared`.

## 1. One-time setup outside the server

**Subdomain.** `cricket.marshyperx.com` on Cloudflare. That is `BETTER_AUTH_URL` (`https://cricket.marshyperx.com`).

**Cloudflare named tunnel.** Zero Trust → Networks → Tunnels → Create a tunnel (Cloudflared).
1. Copy the token from the install command into `TUNNEL_TOKEN`.
2. Public hostnames, in this order (the first match wins):
   - `cricket.marshyperx.com`, path `ws` → service `http://realtime:3001` (the auction draft room)
   - `cricket.marshyperx.com` (no path) → service `http://web:3000`

No router ports are opened. Sign-in is local (email + password, optional authenticator app), so there is no Google or other OAuth setup. See [security.md](security.md) for how accounts, passwords and TLS are handled.

**Recommended Cloudflare settings** for the zone (SSL/TLS → Edge Certificates): Always Use HTTPS on, Minimum TLS Version 1.2, TLS 1.3 on. Post-quantum key agreement to visitors and to the tunnel is on by default; nothing to configure.

## 2. On the server (Unraid, Compose Manager)

In a terminal on the Unraid box:

```sh
git clone https://github.com/mshah0103/fantasycricket.git /mnt/user/appdata/fantasycricket/repo
cd /mnt/user/appdata/fantasycricket/repo
cp .env.example .env
openssl rand -base64 32   # run twice: once for POSTGRES_PASSWORD, once for BETTER_AUTH_SECRET
nano .env                 # fill in every value
chmod 600 .env
```

Start it from the same terminal:

```sh
docker compose up -d --build
docker compose logs -f migrate web
```

To manage it from the Unraid web UI instead (Docker → Compose), add a stack named `fantasycricket` and point its stack directory at `/mnt/user/appdata/fantasycricket/repo` if your Compose Manager version offers that option when adding a stack; otherwise keep using the terminal commands here.

`FC_PGDATA` and `FC_DATA_HOST_DIR` in `.env` keep the database and the Sportmonks archive on the array, so they survive container rebuilds.

**Upgrading from the Google sign-in build:** remove `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` from `.env` (they are ignored now), then `git pull && docker compose up -d --build`. Migration `0006_local_auth` drops the old Google links and signs everyone out; run `docker compose run --rm tools league:access-link --league 1 --email you@example.com` to get your own password link, then hand out invite links from the Commish tab (step 3). You can delete the OAuth client in the Google Cloud console.

## 3. First run

```sh
# The league, the 2027 season, you as commissioner, and 12 placeholder teams.
# It prints a one-time link where you set your own password.
docker compose run --rm tools league:bootstrap --name "Friends League" --year 2027 --commissioner you@example.com

# IPL fixtures, once Sportmonks publishes the 2027 schedule. For a dry run, load 2026's into the 2027 season:
docker compose run --rm tools league:import-fixtures --year 2027 --source-year 2026
```

Open the printed link, set a password (12+ characters; a few random words works well), and you're signed in. Turn on two-factor under **Account** (recommended for the commissioner).

Then use the **Commish** tab: invite each manager's email, then press **Invite link** next to them and send them the link privately (text, WhatsApp). The link works once and expires after 7 days. They pick their name and password and they're in. Then assign and name teams, name the co-commissioner, build the gameweeks, and generate, check and publish the schedule.

**Forgotten password or lost phone.** There is no email service, so the commissioner presses **Reset link** next to the member and sends it to them. It works once for 24 hours, signs them out everywhere, and turns off their two-factor so they can set it up again. If the commissioner is the one locked out, run on the server:

```sh
docker compose run --rm tools league:access-link --league 1 --email you@example.com
```

For a dry run with 2026 fixtures, rebuild gameweeks after the real 2027 import (allowed until GW1 goes live). A dry-run schedule that was published stays published, so publish only the real one, or start a fresh database for the dry run.

## The worker (live season)

The `worker` service needs `SPORTMONKS_API_TOKEN` (without it, it logs a line and exits). Every 30 seconds it:

- polls each fixture of a non-final gameweek on the spec §11 schedule (from 60 minutes before the start every 5 minutes, every 30 seconds while live, every 10 minutes for 2 hours after it finishes), scoring provisional points;
- moves gameweeks from upcoming to live to "waiting to close", keeps every team's lineup in step with its roster, and recomputes win probability at most once a minute per gameweek when points change.

Once a day at 03:00 America/New_York it re-imports fixtures, syncs the IPL squads, then re-pulls and closes every gameweek whose fixtures all finished before 03:00. If the server was down at 03:00 it catches up on the next start, but never closes a gameweek whose last fixture finished after that day's 03:00. The commissioner can close a gameweek early or reopen a final one (with a reason) from the Commish tab.

Every Sportmonks response is archived gzipped under `FC_DATA_HOST_DIR` (roughly 30 MB per match while live, a couple of GB for a season). `docker compose logs -f worker` shows each daily run's summary.

## Updating

```sh
git pull && docker compose pull cloudflared && docker compose up -d --build
```

Migrations run automatically before `web` starts.

## Backups

`scripts/backup.sh` writes a gzipped `pg_dump` and keeps the newest 30. Schedule it daily in the User Scripts plugin:

```sh
BACKUP_DIR=/mnt/user/backups/fantasycricket /mnt/user/appdata/fantasycricket/repo/scripts/backup.sh
```

Restore into a running stack:

```sh
gunzip -c /mnt/user/backups/fantasycricket/fantasy-<time>.sql.gz | docker compose exec -T postgres psql -U fantasy -d fantasy
```

## Local development (Mac)

```sh
pnpm install
docker compose up -d postgres     # or any local Postgres 16
DATABASE_URL=postgres://fantasy:<pw>@localhost:5432/fantasy pnpm db:migrate
```

`postgres` publishes no port by default; for local work, either add `ports: ["5432:5432"]` in a `docker-compose.override.yml` or use a local Postgres. Then put `DATABASE_URL`, `BETTER_AUTH_SECRET` and `BETTER_AUTH_URL=http://localhost:3000` in `apps/web/.env.local` and run `pnpm --filter web dev`. Create your account with `league:bootstrap` (it prints a link) or `league:access-link`. Rate limiting is off in development; set `FC_RATE_LIMIT=1` to try it.
