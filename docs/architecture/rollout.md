# Rollout — Phased delivery plan

Five phases sized ~1 sprint each. Each phase has entry criteria, exit criteria, and a list of which specs/ADRs it implements.

## Phase 1 (P1) — Foundation

**Goal**: Dashboard shows real GSC overview KPIs and top queries for a connected property.

**Entry criteria**:

- All ADRs and specs landed (this docs effort complete)
- docker-compose adjusted for postgres (timescale image), redis, workers

**Scope**:

- Schema: `projects`, `gsc_connections`, `project_gsc_properties`, `sync_jobs` tables with `id`+`cuid` pattern
- Schema: `gsc_daily` + `gsc_daily_query` hypertables only (2 of 7)
- OAuth flow (`/api/gsc/oauth/start`, `/api/gsc/oauth/callback`) with AES-256-GCM token encryption
- Property picker UI flow
- Workers process (`server/workers/index.ts`) running BullMQ queue runners — separate docker-compose service from day 1
- Basic backfill (`gsc:backfill`) and incremental (`gsc:incremental`) for the 2 hypertables
- Project dashboard reads from T2 query-time aggregation over the 2 hypertables (no Redis cache yet)

**Exit criteria**:

- A real GSC property connects end-to-end
- Backfill completes for 90d of data on a test property within 30 min
- Dashboard renders top-10 queries and property KPIs from real data

**Implements**: ADR-001, ADR-003 (partial), ADR-004, data-model (subset), gsc-sync (subset)

## Phase 2 (P2) — Full GSC coverage + auditable observation + adaptive rendering

**Goal**: Pages list and per-page detail render real data; status/redirect history is auditable; static-mode projects use ~95% less Browserless time for status checks.

**Entry criteria**:

- P1 shipped and stable for at least one sprint

**Scope**:

- Remaining 5 GSC hypertables: `gsc_daily_page`, `gsc_daily_query_page`, `gsc_daily_country`, `gsc_daily_query_country`, `gsc_daily_page_country`
- Page discovery from GSC (post-sync hook)
- `pages` table + `page_state_events` event hypertable (dual-write pattern per ADR-006)
- Sitemap parsing (`fast-xml-parser`, sitemap-index recursion)
- `sitemaps` table + `sitemap_fetch_events` + `sitemap_url_membership_events` event hypertables
- Rendering detection: `project:rendering-detect` worker + `projects.renderingMode` + `pages.renderingMode` columns + adaptive status-check dispatcher
- Redirect chain resolution: `undici` for static-mode projects, Browserless for dynamic/auto

**Exit criteria**:

- All 7 GSC hypertables populated for a connected property
- Pages list renders from `pages` table (not dummy data)
- A sitemap URL diff (added/removed in last 30d) is queryable
- A static-mode project completes a status-check sweep in <10% of the time a dynamic-mode project takes

**Implements**: ADR-003 (complete), ADR-006, ADR-007, data-model (complete), gsc-sync (complete), cwv-browserless (page discovery + status check subset)

## Phase 3 (P3) — CWV runtime + realtime progress

**Goal**: CWV page shows real scores for newly discovered pages; user sees live progress during all sync operations.

**Entry criteria**:

- P2 shipped; sitemap + GSC page discovery feeds `pages` correctly

**Scope**:

- Browserless docker-compose service (`ghcr.io/browserless/chromium`)
- `cwv_runs` hypertable (LCP/INP/CLS/FCP + 4 Lighthouse scores + run metadata)
- Project-level device profile setting (`cwvDeviceProfile`)
- Lighthouse run pipeline: `cwv:on-discovery` (high prio) + `cwv:scheduled` (monthly, low prio)
- SSE event stream: `/api/projects/{cuid}/events` endpoint
- Redis Pub/Sub bridge: `events:project:{cuid}` channel + `project:{cuid}:sync-state` snapshot hash
- `useProjectEvents` composable on the frontend
- Dashboard live-progress banner (consumes `activeJobs` from the composable)
- `publishProgress(...)` helper wired into all long-running workers

**Exit criteria**:

- A newly discovered 2xx page triggers a Lighthouse run within 5 minutes
- CWV page renders LCP/INP/CLS + 4 scores for real pages
- User connecting a new GSC property sees live backfill progress in the dashboard banner

**Implements**: ADR-005 (Pub/Sub role), ADR-008, cwv-browserless (complete except scheduled monthly cron), realtime-events (complete)

## Phase 4 (P4) — T2 bitemporal derivations + scheduled CWV

**Goal**: Time-travel queries work; "vs last month" comparisons work; all 2xx pages get monthly CWV refresh.

**Entry criteria**:

- P3 shipped; CWV on-discovery path is stable

**Scope**:

- T2 hypertables: `project_snapshots`, `query_snapshots`, `page_snapshots`, `query_volatilities` (append-only with `validForDate` + `calculatedAt`)
- `t2:derive` worker chain: triggered post-GSC sync, post-CWV run
- Scheduled monthly CWV cron (`cwv:scheduled` selects `pages` with stale `last_cwv_run_at`)
- Dashboard "vs last 28d" comparison reads T2

**Exit criteria**:

- Querying "what was the project KPI summary on date X" returns the snapshot from T2
- A project with 1000+ 2xx pages completes a monthly CWV refresh within 24h
- Dashboard renders both current and 28d-ago top-10 queries side-by-side

**Implements**: ADR-002, data-model spec §6 (T2 tables), cwv-browserless spec §6 (scheduling)

## Phase 5 (P5) — Caching + production hardening

**Goal**: Dashboard p95 <2s at 100 accounts × 10K keywords; observability dashboards live.

**Entry criteria**:

- P4 shipped; T2 derivations land reliably

**Scope**:

- Redis cache warming (`cache:warm` worker) for all dashboard read patterns
- `cachedOrFetch` helper in Nitro API endpoints
- GSC token-bucket rate limiter (Lua script) — global 1200 QPM + per-user 60 QPM
- Idempotency keys for all sync workers (`sync:gsc:*`, `sync:cwv:*`)
- Observability: structured logging, planned metrics for SSE connections, events, queue depth, GSC quota
- Load test against 100×10K target

**Exit criteria**:

- Dashboard p95 <2s sustained under load test
- Cache hit ratio >90% steady-state
- No GSC quota errors under simulated multi-tenant load

**Implements**: ADR-005 (cache + idempotency roles), caching spec, gsc-sync spec §5 (rate limiting)

## Cross-phase concerns

- **Migrations**: each phase ships its own Drizzle migrations; hypertable DDL (`create_hypertable`, `add_compression_policy`) ships as raw SQL inside the migration file
- **Tests**: each phase ships unit tests (Vitest) + at least one integration test (docker-compose test stack)
- **Documentation**: each phase updates relevant specs with implementation notes if the design needed adjustment
