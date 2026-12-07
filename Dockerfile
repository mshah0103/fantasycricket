# syntax=docker/dockerfile:1
# Targets: `web` (the Next.js app), `realtime` (the auction server), `worker` (live scoring + daily run) and `tools` (workspace + tsx, for db:migrate, the league:* CLIs and the demo).
FROM node:22-alpine AS base
RUN corepack enable
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/scoring/package.json packages/scoring/
COPY packages/sportmonks/package.json packages/sportmonks/
COPY packages/cricsheet/package.json packages/cricsheet/
COPY packages/rules/package.json packages/rules/
COPY packages/db/package.json packages/db/
COPY packages/league/package.json packages/league/
COPY apps/web/package.json apps/web/
COPY apps/realtime/package.json apps/realtime/
COPY apps/worker/package.json apps/worker/
COPY packages/projections/package.json packages/projections/
COPY packages/demo/package.json packages/demo/
RUN --mount=type=cache,id=pnpm,target=/root/.local/share/pnpm/store pnpm install --frozen-lockfile

FROM deps AS build
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN pnpm --filter web build

FROM node:22-alpine AS web
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
COPY --from=build --chown=node:node /app/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /app/apps/web/.next/static ./apps/web/.next/static
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD wget -qO- http://127.0.0.1:3000/api/health >/dev/null || exit 1
CMD ["node", "apps/web/server.js"]

FROM deps AS tools
COPY . .
ENTRYPOINT ["pnpm"]
CMD ["db:migrate"]

FROM deps AS realtime
COPY . .
ENV NODE_ENV=production PORT=3001
USER node
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:3001/health >/dev/null || exit 1
CMD ["pnpm", "--filter", "realtime", "start"]

FROM deps AS worker
COPY . .
ENV NODE_ENV=production FC_DATA_DIR=/data
# Runs as root so it can write the raw Sportmonks archive into whatever owns the host's data folder (Unraid appdata).
CMD ["pnpm", "--filter", "worker", "start"]
