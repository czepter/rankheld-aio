# Schema Spec Realignment Design

**Date:** 2026-05-29
**Status:** Approved

## 1. Context

The data-model-design spec (`2026-05-28-data-model-design.md`) describes the intended production schema. Phases 3–4 shipped against interim "ship-fast" shapes: JSONB payloads instead of typed columns, synthetic `bigserial` PKs on append-only time-series tables, `page text` instead of the FK+denormalized-URL pattern, and `event_type+metadata jsonb` instead of typed event columns. These tables are all empty (no external consumers). Migration strategy: rewrite migrations 0002–0006 in-place, add 0007 for sitemap event tables, drop and recreate the `rankheld_aio` database.

## 2. Decision Log

| Decision                         | Choice                               | Rationale                                                                                                                       |
| -------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| Source of truth                  | Spec                                 | Current code was "ship-fast interim," not intentional design                                                                    |
| Migration strategy               | Option A: rewrite in-place + drop DB | Pre-production, no external migration consumers; avoids transitional ALTER SQL                                                  |
| JSONB vs columns for cwv metrics | Typed columns per spec               | t2-derive already does `(metrics->>'lcp')::float`; direct column AVG is ~10-100× faster on compressed hypertable                |
| Synthetic PK on T2 tables        | Drop bigserial id                    | T2 tables are append-only bitemporal; identity = `(project_id, valid_for_date, calculated_at)`; id blocks `create_hypertable()` |
| sitemap event tables             | Create empty with correct shape      | No workers yet; tables created now so schema is complete                                                                        |

## 3. Per-Migration Changes

### 0002_initial_projects_gsc.sql

Append after existing CREATE TABLE + FK + index statements for `gsc_daily` and `gsc_daily_query`:

```sql
-- T1 raw hypertables: gsc_daily, gsc_daily_query
SELECT create_hypertable('gsc_daily', 'date', chunk_time_interval => INTERVAL '7 days', if_not_exists => TRUE);
ALTER TABLE gsc_daily SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'project_gsc_property_id',
  timescaledb.compress_orderby = 'date DESC'
);
SELECT add_compression_policy('gsc_daily', INTERVAL '30 days', if_not_exists => TRUE);

SELECT create_hypertable('gsc_daily_query', 'date', chunk_time_interval => INTERVAL '7 days', if_not_exists => TRUE);
ALTER TABLE gsc_daily_query SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'project_gsc_property_id',
  timescaledb.compress_orderby = 'date DESC, query'
);
SELECT add_compression_policy('gsc_daily_query', INTERVAL '30 days', if_not_exists => TRUE);
```

No column changes. `fetched_at` stays `timestamp` (non-TZ) — spec doesn't change it; TimescaleDB warning is informational only.

### 0003_gsc_hypertables_p2.sql

Three page-dimension tables: rename `page text NOT NULL` → `page_url text NOT NULL` + add `page_id integer` (nullable FK to `pages.id`):

- `gsc_daily_page`: unique on `(project_gsc_property_id, date, page_url)`; compression orderby `date DESC`; index `(project_gsc_property_id, date DESC, clicks DESC)` and `(project_gsc_property_id, page_url, date DESC)`
- `gsc_daily_query_page`: unique on `(project_gsc_property_id, date, query, page_url)`; compression orderby `date DESC, query, page_url`
- `gsc_daily_page_country`: unique on `(project_gsc_property_id, date, page_url, country)`; compression orderby `date DESC, page_url, country`

`gsc_daily_country`, `gsc_daily_query_country` — no column changes (no `page` column in those tables).

### 0004_melted_unus.sql

**`page_state_events`** — full column restructure:

Remove: `event_type text NOT NULL`, `metadata jsonb`
Add: `project_id integer NOT NULL FK(projects.id, ON DELETE CASCADE)`, rename `timestamp timestamptz` → `captured_at timestamptz NOT NULL DEFAULT now()`, `status_code integer`, `redirect_chain jsonb`, `final_url text`, `error_message text`

Add hypertable conversion:

```sql
SELECT create_hypertable('page_state_events', 'captured_at', chunk_time_interval => INTERVAL '7 days', if_not_exists => TRUE);
ALTER TABLE page_state_events SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'page_id',
  timescaledb.compress_orderby = 'captured_at DESC'
);
SELECT add_compression_policy('page_state_events', INTERVAL '30 days', if_not_exists => TRUE);
```

Index: `(page_id, captured_at DESC)` for "latest page state" queries.

**`pages`** — no column changes.

### 0005_great_gambit.sql

**`cwv_runs`** — column restructure:

Remove: `run_type text NOT NULL`, `metrics jsonb`, `pwa_score integer`
Rename: `timestamp timestamptz` → `captured_at timestamptz NOT NULL DEFAULT now()`
Add: `device text NOT NULL DEFAULT 'mobile'` (mobile|desktop), `lcp real`, `fid real`, `inp real`, `cls real`, `fcp real`, `lighthouse_version text`, `run_duration_ms integer`, `error_message text`, `raw_json_url text`

Note: `fid` (First Input Delay) is deprecated as a Core Web Vital but Lighthouse still emits it and `cwv-on-discovery` already extracts it. Adding as nullable column alongside `inp` costs nothing and preserves historical data.
Keep: `page_id`, `project_id`, `cuid_unique`, `performance_score`, `accessibility_score`, `best_practices_score`, `seo_score`
Drop: bigserial `id` — use `cuid` as external identifier; cwvRuns has no inbound FKs so nothing holds the `id`.

Wait — schema.postgres.ts declares `cwvRunsRelations` with `one(pages)` and `one(projects)` — those reference the FK columns, not `id`. And workers reference `cwvRun[0]?.id` only for logging. So dropping `id` is safe; replace log reference with `cwvRun[0]?.cuid`.

Add hypertable + compression:

```sql
SELECT create_hypertable('cwv_runs', 'captured_at', chunk_time_interval => INTERVAL '7 days', if_not_exists => TRUE);
ALTER TABLE cwv_runs SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'project_id',
  timescaledb.compress_orderby = 'captured_at DESC'
);
SELECT add_compression_policy('cwv_runs', INTERVAL '90 days', if_not_exists => TRUE);
```

Indexes: `(project_id, page_id, captured_at DESC)` — spec's recommended index. Keep existing per-run-type index dropped (no `run_type` column).

### 0006_yielding_lilith.sql

**4 T2 tables** — remove `id bigserial PK`, `created_at`, `updated_at`; rename `date` → `valid_for_date date NOT NULL`; add `calculated_at timestamptz NOT NULL DEFAULT now()`.

**`project_snapshots`**: keep `metrics jsonb NOT NULL`, `vs_30d_ago jsonb`; rename `snapshot_at` → `calculated_at`.
**`query_snapshots`**: keep `query`, `clicks`, `impressions`, `ctr`, `position`; drop `trend_30d`, `volatility_score` (moved to `query_volatilities`). No `window_days` here — snapshots are point-in-time, not windowed.
**`page_snapshots`**: keep `page_id nullable FK`, `clicks`, `impressions`, `ctr`, `position`, `status_code`, `rendering_mode`, `avg_cwv_score`; drop `trend_30d`, `volatility_score` (trend/volatility are query-level concepts, not page-snapshot concepts per spec).
**`query_volatilities`**: replace current columns with spec columns: `query`, `window_days integer NOT NULL DEFAULT 30`, `position_delta real`, `clicks_delta real`, `impressions_delta real`, `volatility_score real`. Drop: `position_changes_30d`, `click_variance`, `impression_variance`, `stability_score`.

Self-review note: t2-derive currently writes `trend30d` and `volatilityScore` directly to `query_snapshots` and `page_snapshots` (lines ~616, ~683). These must be removed from those INSERTs; instead t2-derive should write to `query_volatilities` with the new column names. `volatilityScore` calculation already exists — it just needs routing to the right table. The current `query_volatilities` INSERT also needs its column mapping updated (`positionChanges30d` → `positionDelta`, etc.).

All 4: `create_hypertable` on `valid_for_date`, compress after 90d.

Indexes: `(project_id, valid_for_date DESC)` on all 4; `(project_id, valid_for_date DESC, calculated_at DESC)` where time-travel queries are expected (`project_snapshots`).

### 0007_sitemap_events.sql (new)

Two new hypertables:

**`sitemap_fetch_events`**: `project_id integer NOT NULL FK(projects.id)`, `sitemap_id text NOT NULL`, `captured_at timestamptz NOT NULL DEFAULT now()` (partition), `fetch_status text NOT NULL`, `url_count integer`, `new_urls integer`, `removed_urls integer`, `error_message text`. Hypertable on `captured_at`, 7-day chunks. Index: `(project_id, sitemap_id, captured_at DESC)`.

**`sitemap_url_membership_events`**: `project_id integer NOT NULL FK(projects.id)`, `sitemap_id text NOT NULL`, `page_url text NOT NULL`, `captured_at timestamptz NOT NULL DEFAULT now()` (partition), `event text NOT NULL` (added|removed). Hypertable on `captured_at`, 7-day chunks. Index: `(project_id, sitemap_id, captured_at DESC)`, `(project_id, page_url, captured_at DESC)`.

No compression policy (low volume per spec: ~1.2M rows/year total for event hypertables).

## 4. Schema File Changes (schema.postgres.ts)

All changes mirror Section 3. Key items:

- `gscDailyPage`, `gscDailyQueryPage`, `gscDailyPageCountry`: `page: text` → `pageUrl: text`, `pageId: integer nullable`
- `pageStateEvents`: typed columns per spec; rename `timestamp` → `capturedAt`; add `projectId`
- `cwvRuns`: drop `id` / `runType` / `metrics`; rename `timestamp` → `capturedAt`; add `device`, `lcp`, `inp`, `cls`, `fcp`, `lighthouseVersion`, `runDurationMs`, `errorMessage`, `rawJsonUrl`; drop `pwaScore`
- `projectSnapshots`, `querySnapshots`, `pageSnapshots`, `queryVolatilities`: drop `id`/`createdAt`/`updatedAt`; rename `date` → `validForDate`; add `calculatedAt`; `querySnapshots` + `queryVolatilities` add `windowDays`
- Add `sitemapFetchEvents`, `sitemapUrlMembershipEvents` tables + relations

## 5. Worker Code Changes

| File                   | What changes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `gsc-incremental.ts`   | 3 INSERT calls: `page:` → `pageUrl:`, add `pageId: null`; upsert conflict targets updated to `pageUrl` column                                                                                                                                                                                                                                                                                                                                                                                                         |
| `page-status-check.ts` | 2 INSERT calls to `pageStateEvents`: replace `eventType`/`metadata` with typed columns (`statusCode`, `finalUrl`, `errorMessage`, add `projectId`); add `capturedAt`                                                                                                                                                                                                                                                                                                                                                  |
| `page-discovery.ts`    | 1 INSERT call to `pageStateEvents`: replace `eventType: 'discovery'` / metadata with typed columns                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `cwv-on-discovery.ts`  | INSERT: `runType` removed, `timestamp` → `capturedAt`, `metrics` removed, add `lcp`/`inp`/`cls`/`fcp` from existing `extractMetrics()` output, `pwaScore` removed; log reference `cwvRun[0]?.id` → `.cuid`                                                                                                                                                                                                                                                                                                            |
| `cwv-scheduled.ts`     | Same as cwv-on-discovery                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `t2-derive.ts`         | CWV aggregation: `(cwvRuns.metrics->>'lcp')::float` → `cwvRuns.lcp`; same for `fid`/`cls`/`inp`/`performanceScore`; filter on `cwvRuns.capturedAt` (was `timestamp`); 4 INSERT calls: rename `date` → `validForDate`, remove `snapshotAt`/`createdAt`/`updatedAt`, add `calculatedAt`; remove `trend30d`/`volatilityScore` from `querySnapshots` + `pageSnapshots` INSERTs; update `queryVolatilities` INSERT column names (`positionDelta`/`clicksDelta`/`impressionsDelta`/`volatilityScore`, add `windowDays: 30`) |

## 6. Execution Order

1. Rewrite migrations 0002–0006 SQL; create 0007
2. Repair Drizzle snapshots (0002–0006 meta JSON) + add 0007 snapshot; run `drizzle-kit check`
3. Rewrite `schema.postgres.ts` column definitions
4. Update 6 worker files
5. Drop `rankheld_aio` DB; recreate; run `pnpm db:migrate`
6. Run `pnpm tsc --noEmit` — zero errors in `server/db/` and `server/workers/`
7. Commit

## 7. Out of Scope

- Dashboard/API query handlers (none currently exist for the affected tables)
- Cache-warm jobs referencing T2 tables (if any, discovered during implementation)
- `sitemap_*` worker code (no workers for sitemap phases yet)
- `pages.source` column (referenced in spec enums section but not in current schema — separate addition)
