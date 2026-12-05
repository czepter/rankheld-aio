# Tooling and libraries

Pinned versions and rationale for new dependencies introduced in v2. Audience: an engineer about to add or upgrade a library.

## Runtime stack additions

| Library                | Version    | Role                                       | Why chosen                                                                       |
| ---------------------- | ---------- | ------------------------------------------ | -------------------------------------------------------------------------------- |
| `googleapis`           | latest 4.x | GSC API client                             | Google's official Node SDK; handles OAuth refresh, retries, pagination           |
| `google-auth-library`  | 9.x        | OAuth flow primitives                      | Usually bundled by googleapis; explicitly listed for visibility                  |
| `@paralleldrive/cuid2` | 2.x        | CUID generation                            | Collision-resistant, URL-safe, ~24 chars; successor to cuid v1                   |
| `bullmq`               | 5.x        | Job queue                                  | Active maintenance; supports priorities, cron, idempotency keys                  |
| `ioredis`              | 5.x        | Redis client                               | BullMQ's preferred driver; pipelines, Lua scripting, Pub/Sub                     |
| `postgres`             | 3.x        | Postgres driver                            | Lighter and faster than `pg`; works with Drizzle                                 |
| `undici`               | 6.x        | Raw HTTP for static-rendered status checks | Node-native; supports `redirect: 'manual'` for hop-by-hop redirect chain capture |
| `puppeteer-core`       | 26.x       | Worker→Browserless WebSocket               | No bundled Chromium (uses self-hosted Browserless service)                       |
| `lighthouse`           | 13.7.0     | Core Web Vitals runs                       | Runs in a child process of the worker; pinned exactly, see ADR-011               |
| `fast-xml-parser`      | 4.x        | Sitemap XML parsing                        | Streaming-capable; tolerant to malformed XML                                     |
| `p-limit`              | 5.x        | Concurrency control inside workers         | Same pattern v1 used; documented in prior memory                                 |
| `jose`                 | 5.x        | JWT for OAuth state                        | CSRF protection on `/api/gsc/oauth/callback`                                     |

**Encryption at rest:** Use Node's built-in `crypto` module with AES-256-GCM for OAuth tokens. No external library needed.

## Already in stack (for reference)

These are already pinned and need not be revisited unless version constraints conflict:

- `drizzle-orm` — SQL builder and migrations
- `better-auth` — authentication
- `@nuxtjs/i18n` — i18n
- `pinia` — state
- `mjml` + `nodemailer` — emails
- `vitest` — testing
- `zod` — schema validation (used everywhere including new enum-as-text patterns)

## Notable absences

- **No `@timescale/timescaledb` SDK** — hypertable DDL is raw SQL inside Drizzle migrations
- **No `pg` driver** — replaced by `postgres` (lighter, faster)
- **No `socket.io` / WebSocket libs** — SSE chosen per ADR-008

## Docker images

| Image                          | Tag           | Service in compose | Notes                                   |
| ------------------------------ | ------------- | ------------------ | --------------------------------------- |
| `timescale/timescaledb`        | `latest-pg16` | postgres           | Drop-in for postgres:16-alpine          |
| `redis`                        | `7-alpine`    | redis              | —                                       |
| `ghcr.io/browserless/chromium` | `latest`      | browserless        | env: `MAX_CONCURRENT_SESSIONS`, `TOKEN` |
| `axllent/mailpit`              | `latest`      | mailpit            | Already present in dev                  |

## Dev tooling

- `tsx` for running TS workers in dev (`tsx watch server/workers/index.ts`)
- `drizzle-kit` for migration generation (already in package.json)
- `docker-compose.test.yml` (planned) — boots postgres + redis + browserless for integration tests

## Version policy

- Major-version pins in package.json (e.g., `"bullmq": "^5"`)
- Lock-file (`pnpm-lock.yaml`) is authoritative
- Dependency review before any major bump (especially `googleapis`, `bullmq`, `drizzle-orm`)

## Related

- [overview.md](./overview.md) — where each library fits
- [rollout.md](./rollout.md) — what phase introduces each dependency
