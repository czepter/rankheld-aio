# syntax=docker/dockerfile:1.7

FROM node:24-alpine AS deps
WORKDIR /app

ENV COREPACK_ENABLE_STRICT=0
RUN corepack enable && corepack prepare pnpm@9.15.0 --activate

COPY package.json pnpm-lock.yaml .npmrc ./
RUN pnpm install --frozen-lockfile --include=optional

FROM node:24-alpine AS build
WORKDIR /app

ENV COREPACK_ENABLE_STRICT=0
RUN corepack enable && corepack prepare pnpm@9.15.0 --activate

COPY --from=deps /app/node_modules ./node_modules
COPY app ./app
COPY i18n ./i18n
COPY public ./public
COPY server ./server
COPY shared ./shared
COPY components.json drizzle.config.ts eslint.config.mjs nuxt.config.ts tsconfig.json ./
COPY package.json pnpm-lock.yaml .npmrc ./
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
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 CMD node -e "const http=require('node:http');const req=http.request({host:'127.0.0.1',port:3000,path:'/',timeout:4000},(res)=>process.exit(res.statusCode<500?0:1));req.on('error',()=>process.exit(1));req.on('timeout',()=>{req.destroy();process.exit(1)});req.end();"
USER node
CMD ["sh", "-c", "pnpm run db:migrate && exec node .output/server/index.mjs"]
