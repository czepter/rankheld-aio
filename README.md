# Rankheld

Rankheld is a self-hosted SEO tool. It archives Google Search Console data, measures keyword rankings through DataForSEO, and checks the pages of a site (HTTP status, redirects, canonical, robots, Core Web Vitals). Everything runs from one Nuxt app, one worker process, TimescaleDB, Redis and a Browserless instance.

## Features

- **Search Console.** Per-user Google OAuth, a daily data archive per property, query and page views, keyword groups. Setup: [docs/google-gsc-setup.md](docs/google-gsc-setup.md).
- **OnPage.** Page discovery from Search Console data and sitemaps, a per-page status check (status code, redirect chain, canonical, meta robots, robots.txt, title), sitemap membership over time, page groups, and Lighthouse runs through Browserless.
- **SERP tracking.** Tracked keywords and keyword groups, competitors, search volume, ranking history per keyword, alert mails and a weekly summary mail. Needs a DataForSEO account.
- **Annotations.** Dated notes on a project's timeline.
- **MCP.** An MCP server with user tools (projects, performance, annotations, SERP history, keyword target pages, sync events) and admin tools (queues, schedules, DataForSEO recovery, SERP diagnostics). OAuth for clients, user API keys for clients without OAuth, optional static bearer token for the admin tools. See [docs/architecture/mcp-client-setup.md](docs/architecture/mcp-client-setup.md) and [docs/architecture/mcp-runbook.md](docs/architecture/mcp-runbook.md).
- **Admin.** User management, worker and queue overview at `/admin/workers`, DataForSEO console at `/admin/dataforseo`.
- **Languages.** German (default) and English.

Not included: a site crawler (pages come from Search Console data and sitemaps), an issue catalogue, teams or per-project permissions (a user is either `user` or `admin`), two-factor authentication.

## Architecture

- **App.** Nuxt 4 (Vue 3, TypeScript) with the Nitro server: UI, API, MCP endpoint, SSE progress stream.
- **Worker.** A separate Node process (`server/workers/index.ts`) that runs the BullMQ queues and the cron schedules. Same image as the app, different command.
- **Storage.** TimescaleDB (Postgres) for data, Redis for queues, cache, idempotency keys and pub/sub. Raw DataForSEO payloads go to `.data/serp-raw`.
- **Browserless.** Headless Chrome for Lighthouse runs and for pages that render client-side.
- **Layers.** `server/` is `adapters (api/ routes/ emails/ utils/ workers/) → services/ → repositories/ → db/`, enforced by ESLint.

Details: [docs/architecture/overview.md](docs/architecture/overview.md) and the decision records in [docs/architecture/decisions/](docs/architecture/decisions/).

## Quick start

Requirements: Node.js >= 22.18, pnpm 10.34.5 (via Corepack), Docker with Compose.

```bash
corepack enable && pnpm install
cp .env.example .env     # set BETTER_AUTH_SECRET, e.g. openssl rand -base64 32
# docker-compose.override.yml (do not commit):
#   services: { timescaledb: { ports: ["5432:5432"] },
#               redis: { ports: ["6379:6379"] }, browserless: { ports: ["3000:3000"] } }
SERVICE_PASSWORD_BROWSERLESS=changeme-local-dev GOOGLE_CLIENT_ID=unused GOOGLE_CLIENT_SECRET=unused \
  docker compose up -d mailpit timescaledb redis browserless
pnpm db:migrate
pnpm dev:all             # http://localhost:9999, then /register; first user is admin
```

Why the extra steps:

- **Override file.** `docker-compose.yml` publishes no ports for `timescaledb`, `redis` and `browserless`, but `.env.example` points the app at `localhost:5432`, `localhost:6379` and `localhost:3000`. Create `docker-compose.override.yml` in the repository root with this content. Compose reads it automatically. The file is not in `.gitignore`, so do not `git add` it.

  ```yaml
  services:
    timescaledb:
      ports:
        - "5432:5432"
    redis:
      ports:
        - "6379:6379"
    browserless:
      ports:
        - "3000:3000"
  ```

- **Placeholder variables.** Compose resolves the whole file even when you name only some services, and `docker-compose.yml` marks `SERVICE_PASSWORD_BROWSERLESS`, `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` as required. Without them `docker compose up` stops with an interpolation error. Set them on the command line only, not in `.env`: the app reads `.env`, and a placeholder there would look like real Search Console credentials. `SERVICE_PASSWORD_BROWSERLESS` must equal `BROWSERLESS_TOKEN` from `.env` (`changeme-local-dev` in `.env.example`).
- **Origin.** `pnpm dev` listens on `127.0.0.1:9999`, but open the app at `http://localhost:9999`. Better Auth checks the request origin against `BETTER_AUTH_URL`, and `.env.example` sets that to `http://localhost:9999`.
- **First user.** The first account registered at `/register` becomes `admin`. E-mail verification is off unless `AUTH_REQUIRE_EMAIL_VERIFICATION=true` or the app runs with `NODE_ENV=production` and an SMTP host set. Outgoing mail lands in Mailpit at <http://localhost:8025>.
- **Search Console and SERP data.** Neither works until you add credentials: see [docs/google-gsc-setup.md](docs/google-gsc-setup.md) and the DataForSEO variables below.

`pnpm dev:all` starts the app and the worker as two processes. `pnpm dev` and `pnpm dev:worker` start them separately.

## Configuration

Variables live in `.env` (template: [.env.example](.env.example)). The app validates them at boot in `server/infra/env.ts` and names every problem in one error.

| Group             | Variables                                                                                                                                                                                                                                                                                                  |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Required          | `DATABASE_URL`, `REDIS_URL`, `BETTER_AUTH_URL` (app and worker). `BETTER_AUTH_SECRET` (app only).                                                                                                                                                                                                          |
| Search Console    | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `OAUTH_STATE_SECRET`, `GSC_TOKEN_ENC_KEY` (64 hex characters). Unset means Search Console is not connected.                                                                                                                                                    |
| DataForSEO        | `DATAFORSEO_LOGIN`, `DATAFORSEO_PASSWORD`, `DATAFORSEO_BASE_URL` (default `https://api.dataforseo.com`), `DATAFORSEO_POSTBACK_SECRET`, `DATAFORSEO_SERP_DEPTH` (default 20), `SERP_MEASUREMENT_MAX_RETRIES` (default 2), `SERP_RAW_BASE` (default `./.data/serp-raw`). Blank login disables SERP dispatch. |
| Browserless       | `BROWSERLESS_URL`, `BROWSERLESS_TOKEN`, `BROWSERLESS_API_KEY` (Browserless Cloud, used when the token is unset). `SERVICE_PASSWORD_BROWSERLESS` is read by `docker-compose.yml` only.                                                                                                                      |
| MCP               | `ADMIN_MCP_TOKEN` (optional static bearer for the admin MCP), `MCP_OAUTH_JWT_SECRET` (falls back to `BETTER_AUTH_SECRET`), `MCP_INSTANCE_ID` (falls back to the process id).                                                                                                                               |
| Mail              | `NUXT_SMTP_HOST`, `NUXT_SMTP_PORT`, `NUXT_SMTP_USER`, `NUXT_SMTP_PASS`, `NUXT_SMTP_SECURE`, `NUXT_MAIL_FROM`. Defaults in `.env.example` target Mailpit.                                                                                                                                                   |
| Logging           | `LOG_LEVEL`, `LOG_PRETTY`, `SENTRY_DSN` (Sentry-compatible, for example GlitchTip), `SENTRY_ENVIRONMENT`, `SENTRY_RELEASE`.                                                                                                                                                                                |
| Other             | `OG_IMAGE_SECRET`, `AUTH_REQUIRE_EMAIL_VERIFICATION`, `BETTER_AUTH_TRUSTED_ORIGINS`, `DB_POOL_MAX`, `DEV_LOGIN_EMAIL` (dev server only).                                                                                                                                                                   |
| Tests and tooling | `TEST_DATABASE_URL` (see Testing). `AGENT_DATABASE_URL`: read-only database URL for automation, created with `pnpm db:agent-role`; the app does not read it. `PROD_SSH_HOST`: used by `pnpm prod:export`.                                                                                                  |

`SERVICE_PASSWORD_BROWSERLESS`, `AGENT_DATABASE_URL`, `SERP_RAW_BASE`, `SERP_MEASUREMENT_MAX_RETRIES` and `PROD_SSH_HOST` are not in `.env.example`.

Never commit real values. `.gitignore` excludes `.env` and `.env.*` except `.env.example` and `.env.test.example`; check `git status` before you commit any other env file.

## Operations

**Processes.** The image's default command runs migrations and then the app: `node_modules/.bin/tsx server/db/migrate.ts && exec node .output/server/index.mjs` (`Dockerfile`). The image has no pnpm, so starting a container downloads nothing. The worker is a second container from the same image with the command `node .output/server/workers/index.mjs` (built by `pnpm build`, which also runs `pnpm build:worker`).

**Schedules.** The worker registers these cron jobs in `server/workers/lib/cron-scheduler.ts`. The expressions use the time zone of the worker process; the code comments assume UTC.

| Cron           | Task                                                           |
| -------------- | -------------------------------------------------------------- |
| `0 2 * * *`    | Page discovery for every project, then a status check per page |
| `0 */3 * * *`  | Search Console freshness probe, queues incremental syncs       |
| `0 3 * * 0`    | Rendering detection (static or client-rendered) per project    |
| `0 0 1 * *`    | Monthly derived snapshots (T2)                                 |
| `0 3 1 * *`    | Monthly Lighthouse run for 5 pages per project                 |
| `30 5 * * *`   | Daily OnPage rollup (`onpage_daily`)                           |
| `0 4 * * *`    | Daily SERP tracking dispatch                                   |
| `*/30 * * * *` | SERP reconcile                                                 |
| `0 6 * * *`    | Daily search volume                                            |
| `15 6 * * *`   | Daily ranking alerts                                           |
| `0 7 * * 1`    | Weekly ranking summary mail                                    |
| `0 5 1 * *`    | Monthly DataForSEO locations sync                              |
| `30 0 * * *`   | Start due site audits and end runs that have lost their worker |

**Site audits.** The `site-audit` queue crawls one run per job, at most one request a second per host, up to 10,000 pages, 6 hours and 2 hours of waiting out refusals. Only hosts covered by the project's Search Console property are requested.

- Memory: a run may add at most 300 MB of resident memory to the worker.
- Event loop: the 99th percentile delay must stay under 200 ms while a run is active.
- Storage: a run of 10,000 pages with about 100 links each takes about 300 MB. The last three runs of a project keep their pages.
- `AUDIT_MAX_CONCURRENT_RUNS` (default 2): runs crawled at the same time; more wait as queued.
- `AUDIT_FULL_RUNS_KEPT` (default 3): runs per project that keep their pages and links.
- `AUDIT_MAX_RENDERED_PAGES` (default 1000): pages per run rendered in Browserless.

**Lighthouse runs.** The worker runs Lighthouse itself, in a child process per page, against a browser in Browserless. At most two run at once, and each uses 300 MB of memory or more on the worker's host.

**Health.** `GET /api/health` is the readiness check (database and Redis), `GET /api/health/live` is liveness without I/O, `GET /api/health/worker` reports whether a worker is alive (the worker publishes a heartbeat through Redis). Admins see queues, schedules and task events at `/admin/workers`.

**Client address.** The request limits count per client address: the entry `TRUSTED_PROXY_COUNT` places from the right in `X-Forwarded-For` (default `1`, for one reverse proxy in front of the app), else the address of the connection. IPv6 addresses are grouped by `/64` prefix in rate-limit keys. Set `TRUSTED_PROXY_COUNT` to the exact number of trusted proxies you control in front of the app: `0` when exposed directly without a proxy (so a client-supplied `X-Forwarded-For` header is never trusted), `1` behind a single reverse proxy or Cloudflare Tunnel, `2` behind Cloudflare + another proxy.

**Deployment files.**

- `docker-compose.coolify.yml`: template for Coolify. Secrets come from Coolify's `SERVICE_*` variables.
- `docker-compose.prod.yml`: plain Compose deployment. It requires the variables marked `:?` in the file (`POSTGRES_PASSWORD`, `BROWSERLESS_TOKEN`, Google, `OAUTH_STATE_SECRET`, `GSC_TOKEN_ENC_KEY`, `BETTER_AUTH_*`, `OG_IMAGE_SECRET`, `NUXT_SMTP_*`, `NUXT_MAIL_FROM`). Existing installations whose Postgres volume was initialized with the previous default password must either rotate the role password in Postgres before setting a new `POSTGRES_PASSWORD` or set `POSTGRES_PASSWORD` to the volume's existing password until rotated. It does not publish the app port; put a reverse proxy in front.
- The image names in the Compose files are fixed. Publishing a GitHub release whose commit is in `main` pushes the image to `ghcr.io/<owner>/<repository>` (`.github/workflows/docker-ci.yml`), so make sure the name in the file you deploy is the one your CI pushes.

**Backups.** `pnpm db:dump` writes `backups/<db>-<timestamp>.dump`. Restoring needs the TimescaleDB pre- and post-restore calls; see the header of `scripts/db-dump.mjs`.

### Production state export / import

Dev has no seed data and no seed script. To work against realistic data,
`pnpm prod:export` pulls a gzipped snapshot of production (Postgres/
TimescaleDB, serp-raw files, container logs) from the Coolify host over SSH,
and `pnpm prod:import` restores it into the local dev stack.

**Prerequisites:**

- SSH key access to the Coolify host, with docker permissions there
- `PROD_SSH_HOST` set in `.env` (an ssh alias or `user@host`)
- The local dev stack running (`docker compose up -d timescaledb`, with the placeholder variables from the quick start)

```bash
pnpm prod:export --dry-run       # verify ssh + container discovery, writes nothing
pnpm prod:export                 # -> backups/prod-export-<timestamp>.tar.gz

# recommended: test the restore into a scratch database first
pnpm prod:import backups/prod-export-<timestamp>.tar.gz --db app_import_test

# then restore into dev proper (drops and recreates the DATABASE_URL database)
pnpm prod:import backups/prod-export-<timestamp>.tar.gz
```

If Postgres runs somewhere other than this repo's compose stack — a shared
local dev stack, for instance — name the container and its superuser, and
`docker-compose.yml` is skipped entirely:

```bash
pnpm prod:import backups/prod-export-<timestamp>.tar.gz \
  --container databases-postgres-1 --user adonisjs
```

What's included: full Postgres/TimescaleDB dump, `serp-raw` files (raw
DataForSEO payloads, persisted via the `serp_raw_data` volume mounted on both
`app` and `worker`; best-effort in the export — a fresh container with nothing
written yet reports empty), and `docker logs` for app/worker/timescaledb
(gzipped, extracted for inspection only).
**Redis/BullMQ queue state is intentionally not exported**
— it's ephemeral, and the worker re-registers its schedulers on boot.

Data is restored unscrubbed. After importing, set `GSC_TOKEN_ENC_KEY` in
`.env` to production's value, or encrypted GSC refresh tokens are unusable.
The imported database also carries production's real tracked keywords and
schedules — starting `pnpm dev:worker` with real `DATAFORSEO_*` credentials
will post real, billed SERP tasks. Review schedules or blank those
credentials in dev before starting the worker.

## Testing

```bash
pnpm test:unit                    # vitest, unit project; needs no database
```

Integration tests (`*.itest.ts`) need Postgres with TimescaleDB:

1. Set `TEST_DATABASE_URL` in `.env`. The database name must end in `_test`; the harness refuses any other name, and it must not be the `DATABASE_URL` database.
2. `pnpm db:test:reset` drops and recreates that database and applies the migrations.
3. `pnpm test:integration`, or `pnpm test:integration:batched` to run in small batches (a single run over all files has exhausted file descriptors on a shared Postgres).

Without `TEST_DATABASE_URL` the integration suites skip themselves.

To check what CI checks: `NODE_OPTIONS=--max-old-space-size=8192 npx eslint .` and `pnpm typecheck` (see `.github/workflows/test.yml`). `pnpm lint` is `eslint . --fix && prettier --write`, so it changes files; `pnpm typecheck` runs `nuxi typecheck`, which also checks `.vue` files (plain `tsc` does not).

## Contributing

- The base branch is `dev`.
- Read [AGENTS.md](AGENTS.md) before you let automation touch the repository. Short version: never connect to `DATABASE_URL` from an agent or a script (use `AGENT_DATABASE_URL`, which is read-only), run tests only against `TEST_DATABASE_URL`, and start no servers or containers on behalf of the user.
- Layering is a lint error: adapters call services, services call repositories, only repositories import `#server/db`. See [ADR-009](docs/architecture/decisions/ADR-009-service-repository-layering.md) and `eslint.config.mjs`.
- Schema changes: edit `server/db/schema.postgres.ts`, then `pnpm db:generate` and `pnpm db:migrate`.
- Texts go into `i18n/locales/de.ts` and `en.ts`; a test (`i18n/__tests__/locale-parity.test.ts`) fails when the key sets differ.

## License

MIT. See [LICENSE](LICENSE).
