# Nuxt 4 + Shadcn Boilerplate

Opinionated full-stack starter built on Nuxt 4 and shadcn-vue. Includes authentication, transactional email, a persisted database via Drizzle, and a working admin interface — so you can clone, configure env vars, and start building features instead of plumbing.

## What's included

### Application stack

- **Nuxt 4** + Vue 3 + TypeScript, Tailwind 4 with oklch color tokens
- **shadcn-vue** UI components (new-york style, zinc base)
- **Pinia** with persisted state, **vee-validate + Zod** forms
- **@nuxtjs/i18n** with **de** (default) and **en** locales
- **@nuxt/icon** (lucide + bootstrap icon sets), **vue-sonner** toasts, color-mode

### Authentication (Better Auth)

- Email + password sign-up, sign-in, sign-out, sessions
- Mandatory email verification before sign-in
- Password reset by email
- Email change with confirmation
- `role: 'user' | 'admin'` on user, with **first registered user auto-promoted to admin**
- Soft ban via `bannedAt` column (gated in session.create hook)

### Database (Drizzle)

- PostgreSQL via **postgres-js**
- Schema in `server/db/schema.postgres.ts`; migrations in `server/db/migrations/postgres`
- `drizzle-kit` for generation/migration, `drizzle studio` for inspection

### Email (Nodemailer + MJML)

- SMTP via Nodemailer — works with **Resend, Postmark, SES, Mailgun, Gmail** — just point env vars
- Templates in `server/emails/templates/` are TypeScript functions that emit MJML XML, compiled to Outlook-safe HTML server-side via [MJML](https://mjml.io)
- Four templates ship: `verifyEmail`, `passwordReset`, `welcome`, `emailChange`
- Templates are locale-aware (de/en) via the bundle in `server/emails/i18n.ts`
- Dev: **Mailpit** in `docker-compose.yml` catches every outbound email at <http://localhost:8025>

### Admin interface

- Persistent left sidebar layout (`layouts/admin.vue`)
- Pages: dashboard with KPI cards (total / verified / signups today), users list, user detail/edit, settings placeholder
- Admin-only routes gated by `middleware/admin.ts` (role check) and `server/utils/require-admin.ts`
- User actions: edit name/email/role, soft-ban toggle, delete

## Getting started

### Prerequisites

- **Node.js 20+**
- **pnpm 9+** (managed via Corepack — `corepack enable` if not already)
- **Docker** (optional but recommended for local Mailpit + Postgres)

### Install

```bash
git clone <repo-url> my-app
cd my-app
pnpm install
cp .env.example .env
```

Generate sensible secrets in `.env`:

```bash
# In one shell
openssl rand -base64 32   # BETTER_AUTH_SECRET
openssl rand -base64 32   # OG_IMAGE_SECRET
```

### Run

```bash
docker compose up -d mailpit postgres redis browserless # local dev services
pnpm db:migrate                   # applies PostgreSQL migrations
pnpm dev                          # Nuxt/API only: http://localhost:9999
pnpm dev:worker                   # BullMQ workers + cron schedules
```

### Run with Docker image (production-style)

CI builds a single image from `Dockerfile` and pushes it to GitHub Container Registry (`ghcr.io`) via `.github/workflows/docker-ci.yml`.

For a deployment-style setup (app + worker + timescaledb + redis + browserless), use:

```bash
export APP_IMAGE=ghcr.io/rankheld/rankheld-aio:<tag>
docker compose -f docker-compose.prod.yml up -d
```

`docker-compose.prod.yml` intentionally avoids local port publishing for internal services. Only publish `3000` from `app` behind your reverse proxy if needed.

### First user becomes admin

Open <http://localhost:9999/register>, create an account. **You are the first user** — `role` is set to `admin` automatically. Open <http://localhost:8025> to find the verification email; click the link, then visit <http://localhost:9999/admin>.

Register a second account in incognito to verify it gets `role: user` and is denied access to `/admin`.

## Configuration reference (.env)

```env
BETTER_AUTH_URL=http://localhost:9999        # canonical app URL, auth callbacks, OAuth redirects
OG_IMAGE_SECRET=…                            # signs OG image URLs (optional in dev)

DATABASE_URL=postgres://app:app@localhost:5432/app
REDIS_URL=redis://localhost:6379             # queue/cache backend for workers
SERP_RAW_BASE=                               # optional; raw DataForSEO payload dir, default ./.data/serp-raw
BROWSERLESS_URL=http://localhost:3000        # local Browserless; use http://browserless:3000 inside docker
BROWSERLESS_TOKEN=changeme-local-dev         # sent as ?token=... to self-hosted Browserless
BROWSERLESS_API_KEY=                         # optional Cloud fallback when BROWSERLESS_TOKEN is unset

BETTER_AUTH_SECRET=…                         # session/cookie signing
NUXT_SMTP_HOST=localhost                    # Mailpit in dev
NUXT_SMTP_PORT=1025
NUXT_SMTP_USER=
NUXT_SMTP_PASS=
NUXT_SMTP_SECURE=false
NUXT_MAIL_FROM="App <noreply@example.com>"
```

### Production compose-required variables

`docker-compose.prod.yml` requires these environment variables to be present when starting (no defaults):

```env
POSTGRES_USER=
POSTGRES_PASSWORD=
POSTGRES_DB=
DATABASE_URL=
REDIS_URL=
BROWSERLESS_URL=
BROWSERLESS_TOKEN=
BETTER_AUTH_SECRET=
BETTER_AUTH_URL=
OG_IMAGE_SECRET=
NUXT_SMTP_HOST=
NUXT_SMTP_PORT=
NUXT_SMTP_USER=
NUXT_SMTP_PASS=
NUXT_SMTP_SECURE=
NUXT_MAIL_FROM=
```

Optional:

```env
BROWSERLESS_API_KEY=
VERSION=latest                               # optional override for image tag in prod compose
TIMESCALE_IMAGE=timescale/timescaledb:latest-pg18
REDIS_IMAGE=redis:7-alpine
BROWSERLESS_IMAGE=ghcr.io/browserless/chromium:latest
```

## Database Changes

When you add or change tables, update `server/db/schema.postgres.ts`, then generate and apply migrations:

```bash
pnpm db:generate
pnpm db:migrate
```

## Production state export / import

Dev has no seed data and no seed script. To work against realistic data,
`pnpm prod:export` pulls a gzipped snapshot of production (Postgres/
TimescaleDB, serp-raw files, container logs) from the Coolify host over SSH,
and `pnpm prod:import` restores it into the local dev stack.

**Prerequisites:**

- SSH key access to the Coolify host, with docker permissions there
- `PROD_SSH_HOST` set in `.env` (an ssh alias or `user@host`)
- The local dev stack running (`docker compose up -d timescaledb`)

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

## Scripts

- `pnpm dev` — start Nuxt/API dev server with HMR
- `pnpm dev:worker` — start BullMQ workers and cron schedules in a separate process
- `pnpm dev:all` — start Nuxt/API and workers as separate long-running processes
- `pnpm build` — production build
- `pnpm preview` — preview production build
- `pnpm generate` — static site generation
- `pnpm lint:fix` — eslint --fix + prettier --write + typecheck
- `pnpm db:generate` — generate Drizzle migration from schema changes
- `pnpm db:migrate` — apply migrations to the configured DB
- `pnpm db:studio` — Drizzle Studio (browser-based DB inspector)
- `pnpm db:dump` — dump the configured DB to `backups/`
- `pnpm prod:export` — export production DB + files + logs to a gzipped archive (see above)
- `pnpm prod:import` — restore a `prod:export` archive into local dev (see above)

## Project structure

```
app/
  components/
    admin/AdminSidebar.vue
    emails/                       # orphaned (.vue templates from earlier iteration — safe to delete)
    layout/{Header,Footer,Logo}.vue
    ui/                           # shadcn-vue primitives
  composables/useAuth.ts
  lib/auth-client.ts              # Better Auth Vue client
  layouts/{default,admin}.vue
  middleware/{auth,admin}.ts
  pages/
    index.vue about.vue
    login.vue register.vue
    verify-email.vue forgot-password.vue reset-password.vue
    account/index.vue
    admin/{index,settings}.vue
    admin/users/{index,[id]}.vue
  stores/link-groups.ts
i18n/locales/{de,en}.ts
server/
  api/
    auth/[...all].ts              # Better Auth catch-all
    admin/users/{index.get,[id].get,[id].patch,[id].delete}.ts
    admin/stats.get.ts
  db/
    {index,schema,schema.postgres,migrate,types}.ts
    migrations/postgres/
  emails/
    send.ts                       # EmailService (Nodemailer + MJML compile)
    i18n.ts                       # per-locale email strings
    templates/{layout,verifyEmail,passwordReset,welcome,emailChange}.ts  # emit MJML XML
  services/                       # business logic, one dir per domain (20 domains, 95 modules)
    <domain>/*.ts                 # userId in, ownership enforced, domain objects out
    context.ts                    # asSystem() — the only way to act without a user
    errors.ts                     # ServiceError, the adapter-facing failure contract
  repositories/                   # persistence, one file per table (38 modules)
    *.repo.ts                     # Drizzle only; no auth, no business rules
  utils/
    auth.ts                       # Better Auth server config
    require-admin.ts              # 401/403 helper for admin endpoints
  workers/                        # BullMQ processors (a third adapter kind)
docker-compose.yml                # local mailpit, postgres, redis, browserless
drizzle.config.ts                 # PostgreSQL drizzle-kit config
```

`server/` is layered: adapters (`api/`, `routes/`, `emails/`, `utils/`,
`workers/`) → `services/` → `repositories/` → `db/`. Dependencies point one way,
and the boundary is enforced at `error` in CI, not by convention — an adapter
importing `#server/db`, or a service importing `drizzle-orm`, fails the lint
job. See [ADR-009](./docs/architecture/decisions/ADR-009-service-repository-layering.md).

## Design notes

- **MJML over vue-email**: vue-email was evaluated first (the brainstorm picked it for Vue DX) but pivoted to MJML once it became clear Nitro can't compile `.vue` files imported from `server/` without a non-trivial custom Rollup plugin. MJML is a pure-JS server-side compiler that bundles cleanly in Nitro, was the original ask, and gives stronger Outlook/Gmail compatibility guarantees than hand-rolled HTML. Templates are TypeScript functions that return MJML XML — typed props, no extra build step, async compile during send. The `mjml` package v5 is async (`await mjml2html(source)`); the EmailService awaits it before handing HTML to Nodemailer.
- **First-user-becomes-admin** is intentionally lightweight: the race window between SELECT COUNT and UPDATE is microseconds and only matters at first deploy. Mitigation: deploy with no public URL, register your admin account, then expose the URL — the standard pattern used by GitLab, Discourse, and Outline.

## Out of scope (deliberate omissions)

- OAuth / social login (Google, GitHub, etc.) — add via Better Auth plugins
- Two-factor authentication
- Multi-tenancy
- Full RBAC (role + permission matrix) — only a single admin flag ships
- Audit logging
- Admins creating other admins via UI — promote via direct DB update or extend the admin user-edit page

## Scripts cheat-sheet

```bash
pnpm dev                          # Nuxt/API dev server
pnpm dev:worker                   # workers + cron schedules
pnpm dev:all                      # Nuxt/API and workers together
pnpm db:generate                  # after schema changes
pnpm db:migrate                   # apply pending migrations
pnpm db:studio                    # open Drizzle Studio
docker compose up -d mailpit postgres redis browserless # local dev services
docker compose down               # stop docker services
```

## License

MIT — see [LICENSE](LICENSE).
