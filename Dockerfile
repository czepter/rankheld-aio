# syntax=docker/dockerfile:1.7

FROM node:24-alpine AS deps
WORKDIR /app

ENV COREPACK_ENABLE_STRICT=0
RUN corepack enable && corepack prepare pnpm@10.34.5 --activate

COPY package.json pnpm-lock.yaml .npmrc ./
RUN pnpm install --frozen-lockfile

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
# nuxt.config.ts imports this helper; `pnpm build` fails to load without it.
COPY scripts/nested-checkout.mjs ./scripts/nested-checkout.mjs
COPY scripts/api-rate-limit.mjs ./scripts/api-rate-limit.mjs
COPY components.json drizzle.config.ts eslint.config.mjs nuxt.config.ts tsconfig.json ./
COPY package.json pnpm-lock.yaml .npmrc ./
RUN pnpm build

FROM node:24-alpine AS runtime
WORKDIR /app

ENV NODE_ENV=production

COPY --from=build /app/.output ./.output
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/server/db/migrate.ts ./server/db/migrate.ts
COPY --from=build /app/server/db/run-migrations.ts ./server/db/run-migrations.ts
COPY --from=build /app/server/db/migrations/postgres ./server/db/migrations/postgres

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
# Migrations run through the tsx copied in node_modules, not `pnpm run`: this
# stage has no pnpm, and Corepack would download it from registry.npmjs.org on
# every new container (its cache belongs to root, the process runs as `node`),
# so a container that cannot reach the registry never started. `&&` keeps a
# failed migration from starting the server.
CMD ["sh", "-c", "node_modules/.bin/tsx server/db/migrate.ts && exec node .output/server/index.mjs"]
