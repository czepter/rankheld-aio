# syntax=docker/dockerfile:1.7

FROM node:24-alpine AS deps
WORKDIR /app

ENV COREPACK_ENABLE_STRICT=0
RUN apk add --no-cache python3 make g++
RUN corepack enable

COPY package.json pnpm-lock.yaml .npmrc ./
RUN pnpm install --frozen-lockfile --force

FROM node:24-alpine AS build
WORKDIR /app

ENV COREPACK_ENABLE_STRICT=0
RUN corepack enable

COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN pnpm build

FROM node:24-alpine AS runtime
WORKDIR /app

ENV NODE_ENV=production
ENV COREPACK_ENABLE_STRICT=0
RUN corepack enable && corepack prepare pnpm@9.15.0 --activate

COPY --from=build /app/.output ./.output
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/server/db/migrate.ts ./server/db/migrate.ts
COPY --from=build /app/server/db/migrations/postgres ./server/db/migrations/postgres

EXPOSE 3000
CMD ["sh", "-c", "pnpm run db:migrate && exec node .output/server/index.mjs"]
