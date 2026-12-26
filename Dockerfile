# syntax=docker/dockerfile:1.7

FROM node:24-alpine AS deps
WORKDIR /app

ENV COREPACK_ENABLE_STRICT=0
RUN corepack enable && corepack prepare pnpm@10.34.5 --activate

COPY package.json pnpm-lock.yaml .npmrc ./
RUN pnpm install --frozen-lockfile

FROM deps AS prod-deps
# Build-time stage: prune devDependencies once so runtime stages copy only
# production dependencies and never invoke package managers at runtime.
RUN pnpm prune --prod --ignore-scripts

FROM node:24-alpine AS build
WORKDIR /app

ENV COREPACK_ENABLE_STRICT=0
RUN corepack enable && corepack prepare pnpm@10.34.5 --activate

COPY --from=deps /app/node_modules ./node_modules
COPY app ./app
COPY i18n ./i18n
COPY public ./public
COPY server ./server
COPY shared ./shared
# nuxt.config.ts imports these helpers; `pnpm build` fails to load without them.
COPY scripts/nested-checkout.mjs ./scripts/nested-checkout.mjs
COPY scripts/api-rate-limit.mjs ./scripts/api-rate-limit.mjs
COPY components.json drizzle.config.ts eslint.config.mjs nuxt.config.ts tsconfig.json ./
COPY package.json pnpm-lock.yaml .npmrc ./
# Build Nuxt SSR, bundled workers (+ Lighthouse child), and bundled migration
# runner, then stage a worker-free copy of `.output/server` for `runtime-app`.
RUN pnpm build \
  && cp -a .output/server .output/server-app \
  && rm -rf .output/server-app/workers .output/server-app/db

FROM node:24-alpine AS runtime-worker
WORKDIR /app

ENV NODE_ENV=production

COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/.output/server/workers ./.output/server/workers
COPY --from=build /app/.output/lighthouse ./.output/lighthouse

# The commit this image was built from, baked in because `:latest` is a moving
# pointer and OCI labels are not readable from inside a running container — an
# environment variable and a file are the only channels, and this is the one
# server/infra/sentry.ts already reads. Rolling back to an older digest reports
# the older sha for free, which a compose-level variable cannot do.
#
# Placed after every COPY on purpose: a new sha invalidates this layer and
# nothing below it, so the node_modules copy stays cached across commits.
# Empty for a local `docker build`, which is the unset state sentry.ts handles.
ARG SENTRY_RELEASE=""
ENV SENTRY_RELEASE=${SENTRY_RELEASE}

# Raw DataForSEO payloads land here (server/infra/serp-raw-storage.ts), and both
# compose files mount the serp_raw_data volume at this path. WORKDIR creates
# /app as root, the process runs as uid 1000, and this directory is not in the
# build output — so without this line `node` cannot create it and every write
# fails EACCES.
RUN mkdir -p /app/.data/serp-raw && chown -R node:node /app/.data

# The worker serves no HTTP, so it checks its own local heartbeat file written
# every 15s (server/services/health/worker-heartbeat.ts).
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 CMD node -e "const s=require('node:fs').statSync('/tmp/rankheld-worker-heartbeat');process.exit(Date.now()-s.mtimeMs<90000?0:1)"
USER node
CMD ["node", ".output/server/workers/index.mjs"]

FROM node:24-alpine AS runtime-app
WORKDIR /app

ENV NODE_ENV=production

COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/.output/public ./.output/public
COPY --from=build /app/.output/server-app ./.output/server
COPY --from=build /app/.output/server/db/migrate.mjs ./.output/server/db/migrate.mjs
COPY --from=build /app/server/db/migrations/postgres ./server/db/migrations/postgres

# Placed after every COPY on purpose so a new SENTRY_RELEASE invalidates only
# this layer and keeps the node_modules/output copies cached across commits.
ARG SENTRY_RELEASE=""
ENV SENTRY_RELEASE=${SENTRY_RELEASE}

# Raw DataForSEO payloads land here (server/infra/serp-raw-storage.ts), and both
# compose files mount the serp_raw_data volume at this path. WORKDIR creates
# /app as root, the process runs as uid 1000, and this directory is not in the
# build output — so without this line `node` cannot create it and every write
# fails EACCES. Production ran that way: 11 serp_rankings rows, 0 raw keys.
# Docker also seeds a named volume's ownership from the image path when that
# path exists and uses root:root when it does not, so this fixes the mounted
# case too.
RUN mkdir -p /app/.data/serp-raw && chown -R node:node /app/.data

EXPOSE 3000
# Image-level default for `docker run` without compose. Both compose files
# override it per service (the worker serves no HTTP and checks its heartbeat
# file instead). /api/health rather than / — the home page renders from the
# static bundle and answered 200 with the database unreachable. start-period
# covers the migration run plus the Nuxt boot.
HEALTHCHECK --interval=15s --timeout=5s --start-period=120s --retries=3 CMD node -e "const http=require('node:http');const req=http.request({host:'127.0.0.1',port:3000,path:'/api/health',timeout:4000},(res)=>process.exit(res.statusCode<500?0:1));req.on('error',()=>process.exit(1));req.on('timeout',()=>{req.destroy();process.exit(1)});req.end();"
USER node
# Migrations run directly through the bundled ESM runner with plain `node` —
# no tsx and no package manager (RANKH-124 offline-boot invariant). `&&` keeps
# a failed migration from starting the server.
CMD ["sh", "-c", "node .output/server/db/migrate.mjs && exec node .output/server/index.mjs"]

# Default combined runtime target for existing single-image deployments
# (.github/workflows/docker-ci.yml `target: runtime` and docker-compose*.yml
# where both `app` and `worker` share one image). Adds worker bundles on top of
# `runtime-app`.
FROM runtime-app AS runtime
COPY --from=build /app/.output/server/workers ./.output/server/workers
COPY --from=build /app/.output/lighthouse ./.output/lighthouse
