# rankheld-aio — Target Architecture Overview

This document is the entry point for understanding the v2 backend architecture: Google Search Console sync, SERP rank tracking through DataForSEO, page checks and Core Web Vitals measurement via self-hosted Browserless, and the data persistence and caching layers that support fast dashboards at scale.

The architecture is organized as:

1. **Vision** — what's in scope, what's out
2. **Capability matrix** — which features require which data sources
3. **Runtime topology** — the docker-compose services
4. **3-tier persistence** — raw data, bitemporal derivations, hot cache
5. **Identity model** — numeric IDs internally, CUID externally
6. **Cross-cutting concerns** — i18n, secrets, observability
7. **Implementation roadmap** — P1–P5 phased rollout
8. **Shipped since the original plan** — what was built beyond P1–P5

For detailed decisions on architecture, consult the ADRs in `./decisions/`. For subsystem implementation guides, see `../superpowers/specs/`. For the shipped MCP server (user and admin tools, OAuth), see `./mcp-client-setup.md` and `./mcp-runbook.md`; the original design is in `./mcp-oauth-server-plan.md`.

## Vision and non-goals

**In scope (v2):**

- Per-user GSC OAuth and full 7-detail-level data sync (property×date with all combinations of query/page/country)
- Page discovery from GSC + sitemap with redirect-chain resolution and adaptive rendering detection
- Self-hosted Browserless for Lighthouse runs (CWV + Performance/Accessibility/Best-Practices/SEO scores): monthly for 5 pages per project (`server/services/cwv/scheduled.ts`), plus one `cwv-on-discovery` job per discovered URL in every discovery run when the project has `cwvEnabled` (`server/workers/processors/page-discovery.ts`). Neither job filters by HTTP status
- Bitemporal time-travel preserved from v1: T2 derived snapshots with `validForDate` + `calculatedAt`
- Fast dashboards: <2s p95 at 100 accounts × 10K keywords target
- Realtime progress for long-running syncs (SSE + Redis Pub/Sub)
- SERP rank tracking through DataForSEO: tracked keywords, competitors, search volume, alert and weekly summary mails (requires a DataForSEO account)
- i18n (de/en), self-hostable, OSS-only dependencies

**Out of scope (v2):**

- Organisations or teams above projects. A project belongs to one owner (`projects.user_id`); other people join one project at a time as editor or viewer (`project_members`, RANKH-81). Every project-scoped call goes through `requireProjectAccess(actor, cuid, capability)`.
- 2FA

## Capability matrix

| Capability                               | Requires GSC                  | Requires sitemap  | Requires CWV | Notes                                                 |
| ---------------------------------------- | ----------------------------- | ----------------- | ------------ | ----------------------------------------------------- |
| Top queries dashboard                    | yes                           | no                | no           | needs project_gsc_property                            |
| Top pages dashboard                      | yes (or sitemap-only project) | optional          | no           | sitemap-only projects show pages but no click data    |
| Page list + per-page detail              | optional                      | optional          | optional     | pages discoverable from any source                    |
| CWV per page                             | no                            | optional (or GSC) | yes          | needs at least one of GSC/sitemap to populate `pages` |
| Sitemap audit (URL membership over time) | no                            | yes               | no           | sitemap-only project supported                        |
| GSC vs CWV correlation views             | yes                           | optional          | yes          | requires both data sources                            |
| SERP rank tracking                       | no                            | no                | no           | requires a DataForSEO account                         |

Reflects the "projects independent from GSC properties" decision — a project can run with sitemap+CWV only, GSC-only, or both.

## Runtime topology

```
[Browser]                          [Nuxt app server]              [Workers process]
   │                                    │                              │
   ├──► GET /api/projects/{cuid}        │                              │
   │    /events (SSE)                   │                              │
   │    ◄───────────────────────────┤   │                              │
   │                                    │◄─────── SUBSCRIBE events:*   │
   │ (dashboard renders live progress)  │  (via Redis Pub/Sub)         │
   │                                    │                              │
   │    GET /api/projects/{cuid}        │                              │
   │    ◄───────────────────────────┤   │                              │
   │    (reads from T2/T3)               │                              │
   │                                    │                              │
   └────────────────────────────────────┴──────────────────────────────┘
                                        │
              ┌─────────────────────────┼─────────────────────────┐
              │                         │                         │
           Postgres                  Redis                   Browserless
           + Timescale             7-alpine                ghcr.io/browserless
           (T1/T2/T3)              (queue,                    /chromium
           (migrations             cache,
            manage)             idempotency,
                                  pub/sub)
              │
     ┌────────┴─────────────┐
     │ T1: raw hypertables  │
     │ T2: bitemporal       │
     │ T3: not in DB        │
     └──────────────────────┘
              │
              └──► (also: Google Search Console API via OAuth)
```

**Docker Compose services** (`docker-compose.yml`, 6 including Mailpit):

1. **app** — Nuxt 4 (Vue 3 + TypeScript), Nitro server, API endpoints, SSE event stream
2. **worker** — Same image as `app`, different CMD (`node .output/server/workers/index.mjs`): boots BullMQ queue runners and cron schedules for long-running jobs
3. **timescaledb** — `timescale/timescaledb:2.32.3-pg18`, drop-in Postgres with time-series extensions
4. **redis** — `redis:7-alpine`, multi-role: BullMQ queue, dashboard cache, idempotency keys, Pub/Sub channels
5. **browserless** — `ghcr.io/browserless/chromium`, the self-hosted browser the worker drives for Lighthouse runs and rendering

6. **mailpit** — `axllent/mailpit`, catches outgoing mail in development (<http://localhost:8025>)

**Changing the TimescaleDB version.** The image tag is pinned to an exact release in every compose file and in `.github/workflows/test.yml`. A floating tag swaps the image under an existing data volume while the extension stays at its old version, and the background jobs then fail. To move to a new tag:

1. Back up first (`pnpm db:dump`).
2. Change the tag in all five places and deploy it.
3. Run `ALTER EXTENSION timescaledb UPDATE;` as the first command of a new `psql -X` session. The extension must not be loaded yet in that session, and `-X` skips `~/.psqlrc`.
4. Check `SELECT extversion FROM pg_extension WHERE extname = 'timescaledb';` against the new tag, and check that the background jobs run (`timescaledb_information.job_stats`: `last_run_status` is `Success`, no growing `total_failures`).

Existing local databases need step 3 once after pulling this pin.

## The 3-tier persistence model

| Tier             | Storage                                | Lifetime                    | Role                                                          | Examples                                                                                       |
| ---------------- | -------------------------------------- | --------------------------- | ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| **T1 (Raw)**     | TimescaleDB hypertables, append/upsert | Forever (with compression)  | Raw facts as fetched from sources                             | `gsc_daily_*` (7 tables), `cwv_runs`, `page_state_events`, `sitemap_*_events`, `serp_rankings` |
| **T2 (Derived)** | TimescaleDB hypertables, append-only   | Forever (history preserved) | Bitemporal derived state with `validForDate` + `calculatedAt` | `project_snapshots`, `query_snapshots`, `page_snapshots`, `query_volatilities`                 |
| **T3 (Cache)**   | Redis (in-memory, TTL)                 | 5 min–7 days                | Hot-path dashboard reads + idempotency + queue + events       | `project:{cuid}:overview`, `bull:*`, `sync:*`, `events:*`                                      |

**Query trace example:** Render dashboard for project X:

1. API endpoint checks `project:{cuid}:overview` in Redis (T3)
2. Cache hit → return cached KPIs (5ms)
3. Cache miss → query T2 `project_snapshots` for latest snapshot (500ms), SET cache, return

**Time-travel query example:** What was the dashboard on 2026-04-01?

- Read T2 with `SELECT * FROM project_snapshots WHERE project_id = X AND valid_for_date = '2026-04-01' AND calculated_at <= '2026-04-02 00:00:00' ORDER BY calculated_at DESC LIMIT 1`
- Returns the snapshot as it was calculated on or before that date

**Compression strategy:**

- T1 and T2 hypertables compress after 30–90 days (configurable per table)
- `compress_segmentby = 'project_gsc_property_id'` ensures per-tenant scans stay fast after compression

See [ADR-001](./decisions/ADR-001-timescaledb-not-clickhouse.md), [ADR-002](./decisions/ADR-002-bitemporal-t2-over-caggs.md), [ADR-005](./decisions/ADR-005-redis-triple-role.md).

## Identity model

- **All transactional tables** (`projects`, `gsc_connections`, `project_gsc_properties`, `pages`, `sitemaps`, `sync_jobs`, etc.): `BIGSERIAL id` PRIMARY KEY + `TEXT cuid UNIQUE NOT NULL`
- **Internal joins** use `id` (8 bytes, fast indexes)
- **External URLs and API responses** use `cuid` (URL-safe, no enumeration risk, ~24 chars)
- **Hypertables** (time-series): no separate `id`/`cuid` — natural composite keys like `(project_gsc_property_id, date, query)`
- **Better Auth `user.id`** is TEXT (Better Auth's schema); foreign keys to it stay TEXT
- **CUID generation:** `@paralleldrive/cuid2`

Example Drizzle helper:

```ts
export const idColumns = {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  cuid: text("cuid")
    .notNull()
    .unique()
    .$defaultFn(() => createId()),
};
```

## Cross-cutting concerns

**i18n:** Nuxt i18n with de/en locales already wired; new error messages localized in the API

**Secrets:** `.env` + Nuxt `runtimeConfig`. AES-256-GCM encryption for OAuth refresh tokens at rest (`GSC_TOKEN_ENC_KEY` env var)

**Observability:** Structured logging on all worker steps; planned metrics `sse_connections_active`, `events_published_total`, queue depth, GSC quota usage

**Failure modes:**

- Redis down → cache miss falls through to T2 (slower but correct)
- Browserless down → page status checks keep the static fetch result (`server/workers/processors/page-status-check.ts`)
- GSC quota exhausted → backoff + alert

**Testing:** Vitest; unit tests need no database; integration tests (`*.itest.ts`) run against the database named by `TEST_DATABASE_URL`, and CI provides TimescaleDB and Redis as service containers (`.github/workflows/test.yml`); manual verification checklist per spec

## Implementation roadmap

Five phases — see [rollout.md](./rollout.md) for details:

- **P1 — Foundation** (projects, GSC OAuth, 2 hypertables, workers process)
- **P2 — Full GSC + page discovery + auditable events + adaptive rendering**
- **P3 — CWV runtime + SSE realtime**
- **P4 — T2 bitemporal derivations + scheduled CWV**
- **P5 — Redis caching + hardening**

## Shipped since the original plan

Built after P1–P5 and not described in the sections above:

- **SERP rank tracking** through DataForSEO: tracked keywords, keyword groups, competitors, search volume, daily dispatch (`serp-enqueue`), postback plus reconcile sweep (`serp-reconcile`), raw payload storage (`server/infra/serp-raw-storage.ts`), alert mails and a weekly summary mail. `serp_rankings` is a hypertable.
- **Annotations** on a project timeline.
- **Page groups and keyword groups** with rule-based membership.
- **MCP server** with user tools and admin tools, OAuth-based, see `./mcp-client-setup.md`.
- **`onpage_daily`**: a daily per-project rollup of page status, CWV and sitemap coverage counts.

## Related documents

### Architecture Decision Records (`./decisions/`)

- [ADR-001](./decisions/ADR-001-timescaledb-not-clickhouse.md) — TimescaleDB choice
- [ADR-002](./decisions/ADR-002-bitemporal-t2-over-caggs.md) — Bitemporal T2 over CAggs
- [ADR-003](./decisions/ADR-003-seven-hypertables-per-gsc-level.md) — Seven hypertables per GSC level
- [ADR-004](./decisions/ADR-004-dedicated-workers-process.md) — Dedicated workers process
- [ADR-005](./decisions/ADR-005-redis-triple-role.md) — Redis quad role
- [ADR-006](./decisions/ADR-006-event-tables-for-time-travel.md) — Event tables for time-travel
- [ADR-007](./decisions/ADR-007-adaptive-rendering-detection.md) — Adaptive rendering detection
- [ADR-008](./decisions/ADR-008-sse-realtime-progress.md) — SSE realtime progress
- [ADR-009](./decisions/ADR-009-service-repository-layering.md) — Service/repository layering, lint-enforced

### Subsystem specs (`../superpowers/specs/`)

- [Data model](../superpowers/specs/2026-05-28-data-model-design.md)
- [GSC sync](../superpowers/specs/2026-05-28-gsc-sync-design.md)
- [CWV & Browserless](../superpowers/specs/2026-05-28-cwv-browserless-design.md)
- [Caching](../superpowers/specs/2026-05-28-caching-design.md)
- [Realtime events](../superpowers/specs/2026-05-28-realtime-events-design.md)

### Implementation guidance

- [Tooling and libraries](./tooling.md)
- [Phased rollout](./rollout.md)
