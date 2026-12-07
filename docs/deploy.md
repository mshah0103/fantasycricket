# Deploying on Unraid

The app runs as Docker Compose services (spec §14): `postgres`, `migrate` (runs once per start), `web`, `realtime` (the auction draft room), and `cloudflared`. The worker joins in M3.

## 1. One-time setup outside the server

**Subdomain.** Pick one on your Cloudflare domain, e.g. `fantasy.example.com`. That is `BETTER_AUTH_URL` (`https://fantasy.example.com`).

**Google OAuth client.** Google Cloud console → APIs & Services:
1. OAuth consent screen: External, app name, your email. While it is in "Testing", add each manager's Gmail as a test user (up to 100), or publish it (basic scopes need no review).
2. Credentials → Create credentials → OAuth client ID → Web application.
   - Authorized JavaScript origin: `https://fantasy.example.com`
   - Authorized redirect URI: `https://fantasy.example.com/api/auth/callback/google`
3. Copy the client ID and secret into `.env`.

**Cloudflare named tunnel.** Zero Trust → Networks → Tunnels → Create a tunnel (Cloudflared).
1. Copy the token from the install command into `TUNNEL_TOKEN`.
2. Public hostnames, in this order (the first match wins):
   - `fantasy.example.com`, path `ws` → service `http://realtime:3001` (the auction draft room)
   - `fantasy.example.com` (no path) → service `http://web:3000`

No router ports are opened.

## 2. On the server

```sh
git clone https://github.com/mshah0103/fantasycricket.git /mnt/user/appdata/fantasycricket/repo
cd /mnt/user/appdata/fantasycricket/repo
cp .env.example .env   # fill in every value; `openssl rand -base64 32` for BETTER_AUTH_SECRET
docker compose up -d --build
docker compose logs -f migrate web
```

Set `FC_PGDATA` and `FC_DATA_HOST_DIR` in `.env` to paths on the array (e.g. under `/mnt/user/appdata/fantasycricket/`) so the database and the Sportmonks archive survive container rebuilds.

## 3. First run

```sh
# The league, the 2027 season, you as commissioner, and 12 placeholder teams
docker compose run --rm tools league:bootstrap --name "Friends League" --year 2027 --commissioner you@gmail.com

# IPL fixtures, once Sportmonks publishes the 2027 schedule. For a dry run, load 2026's into the 2027 season:
docker compose run --rm tools league:import-fixtures --year 2027 --source-year 2026
```

Then sign in at the subdomain with Google and use the **Commish** tab: invite managers, assign and name teams, name the co-commissioner, build the gameweeks, then generate, check and publish the schedule.

For a dry run with 2026 fixtures, rebuild gameweeks after the real 2027 import (allowed until GW1 goes live). A dry-run schedule that was published stays published, so publish only the real one, or start a fresh database for the dry run.

## Updating

```sh
git pull && docker compose up -d --build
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

`postgres` publishes no port by default; for local work, either add `ports: ["5432:5432"]` in a `docker-compose.override.yml` or use a local Postgres. Then put `DATABASE_URL`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL=http://localhost:3000` and `FC_DEV_PASSWORD_LOGIN=1` in `apps/web/.env.local` and run `pnpm --filter web dev`. The development sign-in form accepts invited emails only and is disabled in production builds.
