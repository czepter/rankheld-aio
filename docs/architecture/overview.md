# rankheld-aio — Target Architecture Overview

This document is the entry point for understanding the v2 backend architecture: Google Search Console sync, Core Web Vitals measurement via self-hosted Browserless, and the data persistence and caching layers that support fast dashboards at scale.

The architecture is organized as:

1. **Vision** — what's in scope, what's out
2. **Capability matrix** — which features require which data sources
3. **Runtime topology** — the 5 docker-compose services
4. **3-tier persistence** — raw data, bitemporal derivations, hot cache
5. **Identity model** — numeric IDs internally, CUID externally
6. **Cross-cutting concerns** — i18n, secrets, observability
7. **Implementation roadmap** — P1–P5 phased rollout

For detailed decisions on architecture, consult the ADRs in `./decisions/`. For subsystem implementation guides, see `../superpowers/specs/`. For the planned Codex/Claude Code MCP integration, see `./mcp-oauth-server-plan.md`.

## Vision and non-goals

**In scope (v2):**

- Per-user GSC OAuth and full 7-detail-level data sync (property×date with all combinations of query/page/country)
- Page discovery from GSC + sitemap with redirect-chain resolution and adaptive rendering detection
- Self-hosted Browserless for Lighthouse runs (CWV + Performance/Accessibility/Best-Practices/SEO scores) on all 2xx pages, monthly + on first identification
- Bitemporal time-travel preserved from v1: T2 derived snapshots with `validForDate` + `calculatedAt`
- Fast dashboards: <2s p95 at 100 accounts × 10K keywords target
- Realtime progress for long-running syncs (SSE + Redis Pub/Sub)
- i18n (de/en), self-hostable, OSS-only dependencies

**Out of scope (v2):**

- Third-party rank tracking (Dataforseo, etc.)
- SERP scraping in P1
- Multi-tenant RBAC beyond user/admin
- 2FA (out of scope per existing README)

## Capability matrix

| Capability                               | Requires GSC                  | Requires sitemap  | Requires CWV | Notes                                                 |
| ---------------------------------------- | ----------------------------- | ----------------- | ------------ | ----------------------------------------------------- |
| Top queries dashboard                    | yes                           | no                | no           | needs project_gsc_property                            |
| Top pages dashboard                      | yes (or sitemap-only project) | optional          | no           | sitemap-only projects show pages but no click data    |
| Page list + per-page detail              | optional                      | optional          | optional     | pages discoverable from any source                    |
| CWV per page                             | no                            | optional (or GSC) | yes          | needs at least one of GSC/sitemap to populate `pages` |
| Sitemap audit (URL membership over time) | no                            | yes               | no           | sitemap-only project supported                        |
| GSC vs CWV correlation views             | yes                           | optional          | yes          | requires both data sources                            |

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

**5 docker-compose services:**

1. **app** — Nuxt 4 (Vue 3 + TypeScript), Nitro server, API endpoints, SSE event stream
2. **workers** — Same image as `app`, different CMD: boots BullMQ queue runners for long-running jobs
3. **postgres** — `timescale/timescaledb:latest-pg16`, drop-in Postgres with time-series extensions
4. **redis** — `redis:7-alpine`, multi-role: BullMQ queue, dashboard cache, idempotency keys, Pub/Sub channels
5. **browserless** — `ghcr.io/browserless/chromium`, self-hosted Lighthouse runner for CWV measurement

Plus **mailpit** (dev-only, already in compose).

## The 3-tier persistence model

| Tier             | Storage                                | Lifetime                    | Role                                                          | Examples                                                                       |
| ---------------- | -------------------------------------- | --------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| **T1 (Raw)**     | TimescaleDB hypertables, append/upsert | Forever (with compression)  | Raw facts as fetched from sources                             | `gsc_daily_*` (7 tables), `cwv_runs`, `page_state_events`, `sitemap_*_events`  |
| **T2 (Derived)** | TimescaleDB hypertables, append-only   | Forever (history preserved) | Bitemporal derived state with `validForDate` + `calculatedAt` | `project_snapshots`, `query_snapshots`, `page_snapshots`, `query_volatilities` |
| **T3 (Cache)**   | Redis (in-memory, TTL)                 | 5 min–7 days                | Hot-path dashboard reads + idempotency + queue + events       | `project:{cuid}:overview`, `bull:*`, `sync:*`, `events:*`                      |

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
- Browserless down → status-check jobs retry
- GSC quota exhausted → backoff + alert

**Testing:** Vitest already in stack; integration tests via docker-compose.test.yml; manual verification checklist per spec

## Implementation roadmap

Five phases — see [rollout.md](./rollout.md) for details:

- **P1 — Foundation** (projects, GSC OAuth, 2 hypertables, workers process)
- **P2 — Full GSC + page discovery + auditable events + adaptive rendering**
- **P3 — CWV runtime + SSE realtime**
- **P4 — T2 bitemporal derivations + scheduled CWV**
- **P5 — Redis caching + hardening**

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
