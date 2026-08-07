# Schema Spec Realignment Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rewrite migrations 0002–0006, add 0007, update schema.postgres.ts, and align 6 worker files so the DB schema matches `docs/superpowers/specs/2026-05-29-schema-spec-realignment-design.md`.

**Architecture:** Option A — rewrite existing migrations in-place (safe because DB is pre-production and empty). No transitional ALTER TABLE migrations: drop `rankheld_aio`, re-run from scratch. Schema changes mirror spec: typed columns replace JSONB payloads in cwv_runs and page_state_events, bigserial PKs removed from T2 tables, page-dimension tables gain `page_url`+`page_id` FK, all time-series tables become TimescaleDB hypertables.

**Tech Stack:** Postgres 18 + TimescaleDB 2.27, Drizzle ORM 0.45, tsx, pnpm

---

## File Map

| File                                                          | Change                                                                                                                                                                        |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `server/db/migrations/postgres/0002_initial_projects_gsc.sql` | Append `create_hypertable` for `gsc_daily` + `gsc_daily_query`                                                                                                                |
| `server/db/migrations/postgres/0003_gsc_hypertables_p2.sql`   | Rename `page→page_url`, add `page_id integer nullable FK` in 3 tables; update unique indexes + compression orderby                                                            |
| `server/db/migrations/postgres/0004_melted_unus.sql`          | Restructure `page_state_events`: typed columns, add `project_id`, rename `timestamp→captured_at`; hypertable                                                                  |
| `server/db/migrations/postgres/0005_great_gambit.sql`         | Restructure `cwv_runs`: drop bigserial `id`, `run_type`, `metrics jsonb`, `pwa_score`; add typed CWV columns; hypertable                                                      |
| `server/db/migrations/postgres/0006_yielding_lilith.sql`      | Restructure 4 T2 tables: drop `id`/`cuid`/`created_at`/`updated_at`; rename `date→valid_for_date`; add `calculated_at`; update `query_volatilities` column names; hypertables |
| `server/db/migrations/postgres/0007_sitemap_events.sql`       | **New** — `sitemap_fetch_events` + `sitemap_url_membership_events` hypertables                                                                                                |
| `server/db/migrations/postgres/meta/_journal.json`            | Add 0007 entry                                                                                                                                                                |
| `server/db/schema.postgres.ts`                                | Mirror all column changes; add sitemap table exports + relations                                                                                                              |
| `server/workers/processors/gsc-incremental.ts`                | `page:` → `pageUrl:`, add `pageId: null`, update conflict targets                                                                                                             |
| `server/workers/processors/page-status-check.ts`              | 2 INSERTs: replace `eventType`/`metadata` with typed columns; add `projectId`                                                                                                 |
| `server/workers/processors/page-discovery.ts`                 | 1 INSERT: replace `eventType`/`metadata` with typed columns; add `projectId`                                                                                                  |
| `server/workers/processors/cwv-on-discovery.ts`               | Replace `runType`/`metrics`/`timestamp`/`pwaScore` with spec columns; `cwvRun[0]?.id` → `.cuid`                                                                               |
| `server/workers/processors/cwv-scheduled.ts`                  | Same as cwv-on-discovery                                                                                                                                                      |
| `server/workers/processors/t2-derive.ts`                      | CWV agg uses columns not JSONB; all 4 T2 INSERTs + DELETEs updated; drop `trend30d` from snapshots; fix `queryVolatilities` column names                                      |

---

## Task 1: Migration 0002 — Hypertables for gsc_daily + gsc_daily_query

**Files:** Modify `server/db/migrations/postgres/0002_initial_projects_gsc.sql`

- [ ] **Step 1: Append hypertable calls at the end of the file**

The file currently ends at line 93. Append:

```sql
--> statement-breakpoint

-- T1 raw hypertables: gsc_daily and gsc_daily_query
SELECT create_hypertable('gsc_daily', 'date', chunk_time_interval => INTERVAL '7 days', if_not_exists => TRUE);
--> statement-breakpoint
ALTER TABLE gsc_daily SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'project_gsc_property_id',
  timescaledb.compress_orderby = 'date DESC'
);
--> statement-breakpoint
SELECT add_compression_policy('gsc_daily', INTERVAL '30 days', if_not_exists => TRUE);
--> statement-breakpoint
SELECT create_hypertable('gsc_daily_query', 'date', chunk_time_interval => INTERVAL '7 days', if_not_exists => TRUE);
--> statement-breakpoint
ALTER TABLE gsc_daily_query SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'project_gsc_property_id',
  timescaledb.compress_orderby = 'date DESC, query'
);
--> statement-breakpoint
SELECT add_compression_policy('gsc_daily_query', INTERVAL '30 days', if_not_exists => TRUE);
```

---

## Task 2: Migration 0003 — page_url + page_id in gsc_daily_page family

**Files:** Rewrite `server/db/migrations/postgres/0003_gsc_hypertables_p2.sql`

- [ ] **Step 1: Write the full replacement file**

The three page-dimension tables change `"page" text NOT NULL` to `"page_url" text NOT NULL` plus a nullable `"page_id" integer` FK column. Replace the entire file with:

```sql
-- Create remaining 5 GSC hypertables for Phase 2.1

-- gsc_daily_page table (page-level daily aggregations)
CREATE TABLE "gsc_daily_page" (
	"project_gsc_property_id" integer NOT NULL,
	"date" date NOT NULL,
	"page_url" text NOT NULL,
	"page_id" integer,
	"clicks" integer NOT NULL,
	"impressions" integer NOT NULL,
	"ctr" real NOT NULL,
	"position" real NOT NULL,
	"fetched_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint

-- gsc_daily_query_page table (query + page-level daily aggregations)
CREATE TABLE "gsc_daily_query_page" (
	"project_gsc_property_id" integer NOT NULL,
	"date" date NOT NULL,
	"query" text NOT NULL,
	"page_url" text NOT NULL,
	"page_id" integer,
	"clicks" integer NOT NULL,
	"impressions" integer NOT NULL,
	"ctr" real NOT NULL,
	"position" real NOT NULL,
	"fetched_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint

-- gsc_daily_country table (country-level daily aggregations)
CREATE TABLE "gsc_daily_country" (
	"project_gsc_property_id" integer NOT NULL,
	"date" date NOT NULL,
	"country" text NOT NULL,
	"clicks" integer NOT NULL,
	"impressions" integer NOT NULL,
	"ctr" real NOT NULL,
	"position" real NOT NULL,
	"fetched_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint

-- gsc_daily_query_country table (query + country-level daily aggregations)
CREATE TABLE "gsc_daily_query_country" (
	"project_gsc_property_id" integer NOT NULL,
	"date" date NOT NULL,
	"query" text NOT NULL,
	"country" text NOT NULL,
	"clicks" integer NOT NULL,
	"impressions" integer NOT NULL,
	"ctr" real NOT NULL,
	"position" real NOT NULL,
	"fetched_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint

-- gsc_daily_page_country table (page + country-level daily aggregations)
CREATE TABLE "gsc_daily_page_country" (
	"project_gsc_property_id" integer NOT NULL,
	"date" date NOT NULL,
	"page_url" text NOT NULL,
	"page_id" integer,
	"country" text NOT NULL,
	"clicks" integer NOT NULL,
	"impressions" integer NOT NULL,
	"ctr" real NOT NULL,
	"position" real NOT NULL,
	"fetched_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint

-- Foreign key constraints for project_gsc_property_id
ALTER TABLE "gsc_daily_page" ADD CONSTRAINT "gsc_daily_page_project_gsc_property_id_project_gsc_properties_i" FOREIGN KEY ("project_gsc_property_id") REFERENCES "public"."project_gsc_properties"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "gsc_daily_query_page" ADD CONSTRAINT "gsc_daily_query_page_project_gsc_property_id_project_gsc_proper" FOREIGN KEY ("project_gsc_property_id") REFERENCES "public"."project_gsc_properties"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "gsc_daily_country" ADD CONSTRAINT "gsc_daily_country_project_gsc_property_id_project_gsc_propertie" FOREIGN KEY ("project_gsc_property_id") REFERENCES "public"."project_gsc_properties"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "gsc_daily_query_country" ADD CONSTRAINT "gsc_daily_query_country_project_gsc_property_id_project_gsc_pro" FOREIGN KEY ("project_gsc_property_id") REFERENCES "public"."project_gsc_properties"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "gsc_daily_page_country" ADD CONSTRAINT "gsc_daily_page_country_project_gsc_property_id_project_gsc_prop" FOREIGN KEY ("project_gsc_property_id") REFERENCES "public"."project_gsc_properties"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint

-- Optional FK from page_id to pages.id (nullable, set after page discovery)
ALTER TABLE "gsc_daily_page" ADD CONSTRAINT "gsc_daily_page_page_id_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."pages"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "gsc_daily_query_page" ADD CONSTRAINT "gsc_daily_query_page_page_id_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."pages"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "gsc_daily_page_country" ADD CONSTRAINT "gsc_daily_page_country_page_id_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."pages"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint

-- Unique deduplication indexes
CREATE UNIQUE INDEX "gsc_daily_page_unique" ON "gsc_daily_page" USING btree ("project_gsc_property_id","date","page_url");
--> statement-breakpoint
CREATE UNIQUE INDEX "gsc_daily_query_page_unique" ON "gsc_daily_query_page" USING btree ("project_gsc_property_id","date","query","page_url");
--> statement-breakpoint
CREATE UNIQUE INDEX "gsc_daily_country_unique" ON "gsc_daily_country" USING btree ("project_gsc_property_id","date","country");
--> statement-breakpoint
CREATE UNIQUE INDEX "gsc_daily_query_country_unique" ON "gsc_daily_query_country" USING btree ("project_gsc_property_id","date","query","country");
--> statement-breakpoint
CREATE UNIQUE INDEX "gsc_daily_page_country_unique" ON "gsc_daily_page_country" USING btree ("project_gsc_property_id","date","page_url","country");
--> statement-breakpoint

-- Convert all 5 tables to TimescaleDB hypertables with 7-day chunks
SELECT create_hypertable('gsc_daily_page', 'date', chunk_time_interval => INTERVAL '7 days', if_not_exists => TRUE);
--> statement-breakpoint
SELECT create_hypertable('gsc_daily_query_page', 'date', chunk_time_interval => INTERVAL '7 days', if_not_exists => TRUE);
--> statement-breakpoint
SELECT create_hypertable('gsc_daily_country', 'date', chunk_time_interval => INTERVAL '7 days', if_not_exists => TRUE);
--> statement-breakpoint
SELECT create_hypertable('gsc_daily_query_country', 'date', chunk_time_interval => INTERVAL '7 days', if_not_exists => TRUE);
--> statement-breakpoint
SELECT create_hypertable('gsc_daily_page_country', 'date', chunk_time_interval => INTERVAL '7 days', if_not_exists => TRUE);
--> statement-breakpoint

-- Compression policies
ALTER TABLE gsc_daily_page SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'project_gsc_property_id',
  timescaledb.compress_orderby = 'date DESC'
);
--> statement-breakpoint
SELECT add_compression_policy('gsc_daily_page', INTERVAL '30 days', if_not_exists => TRUE);
--> statement-breakpoint

ALTER TABLE gsc_daily_query_page SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'project_gsc_property_id',
  timescaledb.compress_orderby = 'date DESC, query, page_url'
);
--> statement-breakpoint
SELECT add_compression_policy('gsc_daily_query_page', INTERVAL '30 days', if_not_exists => TRUE);
--> statement-breakpoint

ALTER TABLE gsc_daily_country SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'project_gsc_property_id',
  timescaledb.compress_orderby = 'date DESC'
);
--> statement-breakpoint
SELECT add_compression_policy('gsc_daily_country', INTERVAL '30 days', if_not_exists => TRUE);
--> statement-breakpoint

ALTER TABLE gsc_daily_query_country SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'project_gsc_property_id',
  timescaledb.compress_orderby = 'date DESC, query, country'
);
--> statement-breakpoint
SELECT add_compression_policy('gsc_daily_query_country', INTERVAL '30 days', if_not_exists => TRUE);
--> statement-breakpoint

ALTER TABLE gsc_daily_page_country SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'project_gsc_property_id',
  timescaledb.compress_orderby = 'date DESC, page_url, country'
);
--> statement-breakpoint
SELECT add_compression_policy('gsc_daily_page_country', INTERVAL '30 days', if_not_exists => TRUE);
--> statement-breakpoint

-- Query performance indexes
CREATE INDEX IF NOT EXISTS gsc_daily_page_proj_date_clicks_idx ON gsc_daily_page (project_gsc_property_id, date DESC, clicks DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS gsc_daily_page_proj_page_idx ON gsc_daily_page (project_gsc_property_id, page_url, date DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS gsc_daily_query_page_proj_date_clicks_idx ON gsc_daily_query_page (project_gsc_property_id, date DESC, clicks DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS gsc_daily_query_page_proj_query_page_idx ON gsc_daily_query_page (project_gsc_property_id, query, page_url, date DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS gsc_daily_country_proj_date_clicks_idx ON gsc_daily_country (project_gsc_property_id, date DESC, clicks DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS gsc_daily_country_proj_country_idx ON gsc_daily_country (project_gsc_property_id, country, date DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS gsc_daily_query_country_proj_date_clicks_idx ON gsc_daily_query_country (project_gsc_property_id, date DESC, clicks DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS gsc_daily_query_country_proj_query_country_idx ON gsc_daily_query_country (project_gsc_property_id, query, country, date DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS gsc_daily_page_country_proj_date_clicks_idx ON gsc_daily_page_country (project_gsc_property_id, date DESC, clicks DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS gsc_daily_page_country_proj_page_country_idx ON gsc_daily_page_country (project_gsc_property_id, page_url, country, date DESC);
```

---

## Task 3: Migration 0004 — Restructure page_state_events

**Files:** Rewrite `server/db/migrations/postgres/0004_melted_unus.sql`

- [ ] **Step 1: Write the replacement file**

The `pages` CREATE TABLE is unchanged. Only `page_state_events` is restructured. Note: the `page_id → pages.id` FK must come after `pages` is created, and `project_id → projects.id` FK references a table from migration 0002, so it exists already.

```sql
CREATE TABLE "pages" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"cuid" text NOT NULL,
	"project_id" integer NOT NULL,
	"url" text NOT NULL,
	"last_seen_date" date,
	"rendering_mode" text,
	"status_code" integer,
	"last_status_check_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "pages_cuid_unique" UNIQUE("cuid")
);
--> statement-breakpoint
CREATE TABLE "page_state_events" (
	"page_id" integer NOT NULL,
	"project_id" integer NOT NULL,
	"captured_at" timestamp with time zone DEFAULT now() NOT NULL,
	"status_code" integer,
	"redirect_chain" jsonb,
	"final_url" text,
	"error_message" text
);
--> statement-breakpoint
ALTER TABLE "pages" ADD CONSTRAINT "pages_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "page_state_events" ADD CONSTRAINT "page_state_events_page_id_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."pages"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "page_state_events" ADD CONSTRAINT "page_state_events_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "pages_unique" ON "pages" USING btree ("project_id","url");
--> statement-breakpoint
CREATE INDEX "pages_project_status_check_idx" ON "pages" USING btree ("project_id","last_status_check_at");
--> statement-breakpoint
CREATE INDEX "pages_project_rendering_idx" ON "pages" USING btree ("project_id","rendering_mode");
--> statement-breakpoint
SELECT create_hypertable('page_state_events', 'captured_at', chunk_time_interval => INTERVAL '7 days', if_not_exists => TRUE);
--> statement-breakpoint
ALTER TABLE page_state_events SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'page_id',
  timescaledb.compress_orderby = 'captured_at DESC'
);
--> statement-breakpoint
SELECT add_compression_policy('page_state_events', INTERVAL '30 days', if_not_exists => TRUE);
--> statement-breakpoint
CREATE INDEX "page_state_events_page_captured_idx" ON "page_state_events" USING btree ("page_id","captured_at" DESC);
```

---

## Task 4: Migration 0005 — Restructure cwv_runs

**Files:** Rewrite `server/db/migrations/postgres/0005_great_gambit.sql`

- [ ] **Step 1: Write the replacement file**

Drop bigserial `id`; keep `cuid` as the external row identifier. Drop `run_type`, `metrics jsonb`, `pwa_score`. Rename `timestamp` → `captured_at`. Add `device`, `lcp`, `fid`, `inp`, `cls`, `fcp`, `lighthouse_version`, `run_duration_ms`, `error_message`, `raw_json_url`.

```sql
CREATE TABLE "cwv_runs" (
	"cuid" text NOT NULL,
	"page_id" integer NOT NULL,
	"project_id" integer NOT NULL,
	"captured_at" timestamp with time zone DEFAULT now() NOT NULL,
	"device" text DEFAULT 'mobile' NOT NULL,
	"lcp" real,
	"fid" real,
	"inp" real,
	"cls" real,
	"fcp" real,
	"performance_score" integer,
	"accessibility_score" integer,
	"best_practices_score" integer,
	"seo_score" integer,
	"lighthouse_version" text,
	"run_duration_ms" integer,
	"error_message" text,
	"raw_json_url" text,
	CONSTRAINT "cwv_runs_cuid_unique" UNIQUE("cuid")
);
--> statement-breakpoint
ALTER TABLE "cwv_runs" ADD CONSTRAINT "cwv_runs_page_id_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."pages"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "cwv_runs" ADD CONSTRAINT "cwv_runs_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
SELECT create_hypertable('cwv_runs', 'captured_at', chunk_time_interval => INTERVAL '7 days', if_not_exists => TRUE);
--> statement-breakpoint
ALTER TABLE cwv_runs SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'project_id',
  timescaledb.compress_orderby = 'captured_at DESC'
);
--> statement-breakpoint
SELECT add_compression_policy('cwv_runs', INTERVAL '90 days', if_not_exists => TRUE);
--> statement-breakpoint
CREATE INDEX "cwv_runs_project_page_captured_idx" ON "cwv_runs" USING btree ("project_id","page_id","captured_at" DESC);
```

---

## Task 5: Migration 0006 — Restructure T2 tables

**Files:** Rewrite `server/db/migrations/postgres/0006_yielding_lilith.sql`

- [ ] **Step 1: Write the replacement file**

All 4 tables: drop `id bigserial PK`, drop `cuid`, drop `created_at`/`updated_at`, rename `date` → `valid_for_date`, add `calculated_at`. For `query_volatilities`: rename columns to spec names and add `window_days`.

```sql
CREATE TABLE "page_snapshots" (
	"project_id" integer NOT NULL,
	"page_id" integer,
	"valid_for_date" date NOT NULL,
	"calculated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"clicks" integer NOT NULL,
	"impressions" integer NOT NULL,
	"ctr" real NOT NULL,
	"position" real NOT NULL,
	"status_code" integer,
	"rendering_mode" text,
	"avg_cwv_score" integer
);
--> statement-breakpoint
CREATE TABLE "project_snapshots" (
	"project_id" integer NOT NULL,
	"valid_for_date" date NOT NULL,
	"calculated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"metrics" jsonb NOT NULL,
	"vs_30d_ago" jsonb
);
--> statement-breakpoint
CREATE TABLE "query_snapshots" (
	"project_id" integer NOT NULL,
	"query" text NOT NULL,
	"valid_for_date" date NOT NULL,
	"calculated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"clicks" integer NOT NULL,
	"impressions" integer NOT NULL,
	"ctr" real NOT NULL,
	"position" real NOT NULL
);
--> statement-breakpoint
CREATE TABLE "query_volatilities" (
	"project_id" integer NOT NULL,
	"query" text NOT NULL,
	"window_days" integer DEFAULT 30 NOT NULL,
	"valid_for_date" date NOT NULL,
	"calculated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"position_delta" real,
	"clicks_delta" real,
	"impressions_delta" real,
	"volatility_score" real
);
--> statement-breakpoint
ALTER TABLE "page_snapshots" ADD CONSTRAINT "page_snapshots_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "page_snapshots" ADD CONSTRAINT "page_snapshots_page_id_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."pages"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "project_snapshots" ADD CONSTRAINT "project_snapshots_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "query_snapshots" ADD CONSTRAINT "query_snapshots_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "query_volatilities" ADD CONSTRAINT "query_volatilities_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
SELECT create_hypertable('page_snapshots', 'valid_for_date', chunk_time_interval => INTERVAL '30 days', if_not_exists => TRUE);
--> statement-breakpoint
SELECT create_hypertable('project_snapshots', 'valid_for_date', chunk_time_interval => INTERVAL '30 days', if_not_exists => TRUE);
--> statement-breakpoint
SELECT create_hypertable('query_snapshots', 'valid_for_date', chunk_time_interval => INTERVAL '30 days', if_not_exists => TRUE);
--> statement-breakpoint
SELECT create_hypertable('query_volatilities', 'valid_for_date', chunk_time_interval => INTERVAL '30 days', if_not_exists => TRUE);
--> statement-breakpoint
ALTER TABLE page_snapshots SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'project_id',
  timescaledb.compress_orderby = 'valid_for_date DESC, calculated_at DESC'
);
--> statement-breakpoint
SELECT add_compression_policy('page_snapshots', INTERVAL '90 days', if_not_exists => TRUE);
--> statement-breakpoint
ALTER TABLE project_snapshots SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'project_id',
  timescaledb.compress_orderby = 'valid_for_date DESC, calculated_at DESC'
);
--> statement-breakpoint
SELECT add_compression_policy('project_snapshots', INTERVAL '90 days', if_not_exists => TRUE);
--> statement-breakpoint
ALTER TABLE query_snapshots SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'project_id',
  timescaledb.compress_orderby = 'valid_for_date DESC, calculated_at DESC'
);
--> statement-breakpoint
SELECT add_compression_policy('query_snapshots', INTERVAL '90 days', if_not_exists => TRUE);
--> statement-breakpoint
ALTER TABLE query_volatilities SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'project_id',
  timescaledb.compress_orderby = 'valid_for_date DESC, calculated_at DESC'
);
--> statement-breakpoint
SELECT add_compression_policy('query_volatilities', INTERVAL '90 days', if_not_exists => TRUE);
--> statement-breakpoint
CREATE INDEX "page_snapshots_project_date_idx" ON "page_snapshots" USING btree ("project_id","valid_for_date" DESC NULLS LAST);
--> statement-breakpoint
CREATE INDEX "page_snapshots_page_date_idx" ON "page_snapshots" USING btree ("page_id","valid_for_date" DESC NULLS LAST);
--> statement-breakpoint
CREATE INDEX "project_snapshots_project_date_calc_idx" ON "project_snapshots" USING btree ("project_id","valid_for_date" DESC NULLS LAST,"calculated_at" DESC NULLS LAST);
--> statement-breakpoint
CREATE INDEX "query_snapshots_project_date_idx" ON "query_snapshots" USING btree ("project_id","valid_for_date" DESC NULLS LAST);
--> statement-breakpoint
CREATE INDEX "query_snapshots_query_date_idx" ON "query_snapshots" USING btree ("query","valid_for_date" DESC NULLS LAST);
--> statement-breakpoint
CREATE INDEX "query_volatilities_project_date_idx" ON "query_volatilities" USING btree ("project_id","valid_for_date" DESC NULLS LAST);
--> statement-breakpoint
CREATE INDEX "query_volatilities_query_date_idx" ON "query_volatilities" USING btree ("query","valid_for_date" DESC NULLS LAST);
```

---

## Task 6: Migration 0007 — Sitemap event tables (new file)

**Files:** Create `server/db/migrations/postgres/0007_sitemap_events.sql`

- [ ] **Step 1: Create the file**

```sql
-- Sitemap event hypertables for time-travel queries (Phase 6+)
-- Writers: sitemap sync workers (not yet implemented)

CREATE TABLE "sitemap_fetch_events" (
	"project_id" integer NOT NULL,
	"sitemap_id" text NOT NULL,
	"captured_at" timestamp with time zone DEFAULT now() NOT NULL,
	"fetch_status" text NOT NULL,
	"url_count" integer,
	"new_urls" integer,
	"removed_urls" integer,
	"error_message" text
);
--> statement-breakpoint
CREATE TABLE "sitemap_url_membership_events" (
	"project_id" integer NOT NULL,
	"sitemap_id" text NOT NULL,
	"page_url" text NOT NULL,
	"captured_at" timestamp with time zone DEFAULT now() NOT NULL,
	"event" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sitemap_fetch_events" ADD CONSTRAINT "sitemap_fetch_events_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "sitemap_url_membership_events" ADD CONSTRAINT "sitemap_url_membership_events_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
SELECT create_hypertable('sitemap_fetch_events', 'captured_at', chunk_time_interval => INTERVAL '7 days', if_not_exists => TRUE);
--> statement-breakpoint
SELECT create_hypertable('sitemap_url_membership_events', 'captured_at', chunk_time_interval => INTERVAL '7 days', if_not_exists => TRUE);
--> statement-breakpoint
CREATE INDEX "sitemap_fetch_events_project_sitemap_idx" ON "sitemap_fetch_events" USING btree ("project_id","sitemap_id","captured_at" DESC);
--> statement-breakpoint
CREATE INDEX "sitemap_url_membership_project_sitemap_idx" ON "sitemap_url_membership_events" USING btree ("project_id","sitemap_id","captured_at" DESC);
--> statement-breakpoint
CREATE INDEX "sitemap_url_membership_project_url_idx" ON "sitemap_url_membership_events" USING btree ("project_id","page_url","captured_at" DESC);
```

---

## Task 7: Update _journal.json for 0007

**Files:** Modify `server/db/migrations/postgres/meta/_journal.json`

- [ ] **Step 1: Add entry for migration 0007**

Add after the existing idx=6 entry (keep all existing entries unchanged):

```json
{
  "idx": 7,
  "version": "7",
  "when": 1748476800000,
  "tag": "0007_sitemap_events",
  "breakpoints": true
}
```

The full file should become:

```json
{
  "version": "7",
  "dialect": "postgresql",
  "entries": [
    {
      "idx": 0,
      "version": "7",
      "when": 1780033556984,
      "tag": "0000_setup_timescaledb",
      "breakpoints": true
    },
    {
      "idx": 1,
      "version": "7",
      "when": 1780033556985,
      "tag": "0001_cloudy_lethal_legion",
      "breakpoints": true
    },
    {
      "idx": 2,
      "version": "7",
      "when": 1780033576020,
      "tag": "0002_initial_projects_gsc",
      "breakpoints": true
    },
    {
      "idx": 3,
      "version": "7",
      "when": 1780045849484,
      "tag": "0003_gsc_hypertables_p2",
      "breakpoints": true
    },
    {
      "idx": 4,
      "version": "7",
      "when": 1780046943996,
      "tag": "0004_melted_unus",
      "breakpoints": true
    },
    {
      "idx": 5,
      "version": "7",
      "when": 1780052371035,
      "tag": "0005_great_gambit",
      "breakpoints": true
    },
    {
      "idx": 6,
      "version": "7",
      "when": 1780057684364,
      "tag": "0006_yielding_lilith",
      "breakpoints": true
    },
    {
      "idx": 7,
      "version": "7",
      "when": 1748476800000,
      "tag": "0007_sitemap_events",
      "breakpoints": true
    }
  ]
}
```

---

## Task 8: Update schema.postgres.ts — GSC page tables + page_state_events

**Files:** Modify `server/db/schema.postgres.ts`

- [ ] **Step 1: Update gscDailyPage, gscDailyQueryPage, gscDailyPageCountry**

Replace the three page-dimension table definitions. Find by `export const gscDailyPage` (line ~227), `gscDailyQueryPage` (~250), `gscDailyPageCountry` (~323).

Replace `gscDailyPage`:

```ts
export const gscDailyPage = pgTable(
  "gsc_daily_page",
  {
    projectGscPropertyId: integer("project_gsc_property_id")
      .notNull()
      .references(() => projectGscProperties.id, { onDelete: "cascade" }),
    date: date("date").notNull(),
    pageUrl: text("page_url").notNull(),
    pageId: integer("page_id").references(() => pages.id, {
      onDelete: "setNull",
    }),
    clicks: integer("clicks").notNull(),
    impressions: integer("impressions").notNull(),
    ctr: real("ctr").notNull(),
    position: real("position").notNull(),
    fetchedAt: timestamp("fetched_at").notNull().defaultNow(),
  },
  (table) => ({
    unique: uniqueIndex("gsc_daily_page_unique").on(
      table.projectGscPropertyId,
      table.date,
      table.pageUrl,
    ),
  }),
);
```

Replace `gscDailyQueryPage`:

```ts
export const gscDailyQueryPage = pgTable(
  "gsc_daily_query_page",
  {
    projectGscPropertyId: integer("project_gsc_property_id")
      .notNull()
      .references(() => projectGscProperties.id, { onDelete: "cascade" }),
    date: date("date").notNull(),
    query: text("query").notNull(),
    pageUrl: text("page_url").notNull(),
    pageId: integer("page_id").references(() => pages.id, {
      onDelete: "setNull",
    }),
    clicks: integer("clicks").notNull(),
    impressions: integer("impressions").notNull(),
    ctr: real("ctr").notNull(),
    position: real("position").notNull(),
    fetchedAt: timestamp("fetched_at").notNull().defaultNow(),
  },
  (table) => ({
    unique: uniqueIndex("gsc_daily_query_page_unique").on(
      table.projectGscPropertyId,
      table.date,
      table.query,
      table.pageUrl,
    ),
  }),
);
```

Replace `gscDailyPageCountry`:

```ts
export const gscDailyPageCountry = pgTable(
  "gsc_daily_page_country",
  {
    projectGscPropertyId: integer("project_gsc_property_id")
      .notNull()
      .references(() => projectGscProperties.id, { onDelete: "cascade" }),
    date: date("date").notNull(),
    pageUrl: text("page_url").notNull(),
    pageId: integer("page_id").references(() => pages.id, {
      onDelete: "setNull",
    }),
    country: text("country").notNull(),
    clicks: integer("clicks").notNull(),
    impressions: integer("impressions").notNull(),
    ctr: real("ctr").notNull(),
    position: real("position").notNull(),
    fetchedAt: timestamp("fetched_at").notNull().defaultNow(),
  },
  (table) => ({
    unique: uniqueIndex("gsc_daily_page_country_unique").on(
      table.projectGscPropertyId,
      table.date,
      table.pageUrl,
      table.country,
    ),
  }),
);
```

- [ ] **Step 2: Update pageStateEvents**

Replace the `pageStateEvents` definition (currently around line 377):

```ts
export const pageStateEvents = pgTable("page_state_events", {
  pageId: integer("page_id")
    .notNull()
    .references(() => pages.id, { onDelete: "cascade" }),
  projectId: integer("project_id")
    .notNull()
    .references(() => projects.id, { onDelete: "cascade" }),
  capturedAt: timestamp("captured_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  statusCode: integer("status_code"),
  redirectChain: jsonb("redirect_chain"),
  finalUrl: text("final_url"),
  errorMessage: text("error_message"),
});
```

Also update `pageStateEventsRelations` to remove the `timestamp`/`eventType`/`metadata` references — the relation to `page` stays unchanged.

---

## Task 9: Update schema.postgres.ts — cwv_runs

**Files:** Modify `server/db/schema.postgres.ts`

- [ ] **Step 1: Replace cwvRuns table definition** (currently lines ~409–446)

```ts
export const cwvRuns = pgTable(
  "cwv_runs",
  {
    cuid: text("cuid")
      .notNull()
      .unique("cwv_runs_cuid_unique")
      .$defaultFn(() => createId()),
    pageId: integer("page_id")
      .notNull()
      .references(() => pages.id, { onDelete: "cascade" }),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    capturedAt: timestamp("captured_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    device: text("device").notNull().default("mobile"),
    lcp: real("lcp"),
    fid: real("fid"),
    inp: real("inp"),
    cls: real("cls"),
    fcp: real("fcp"),
    performanceScore: integer("performance_score"),
    accessibilityScore: integer("accessibility_score"),
    bestPracticesScore: integer("best_practices_score"),
    seoScore: integer("seo_score"),
    lighthouseVersion: text("lighthouse_version"),
    runDurationMs: integer("run_duration_ms"),
    errorMessage: text("error_message"),
    rawJsonUrl: text("raw_json_url"),
  },
  (table) => ({
    projectPageCapturedIdx: index("cwv_runs_project_page_captured_idx").on(
      table.projectId,
      table.pageId,
      table.capturedAt.desc(),
    ),
  }),
);
```

Note: `cwvRuns` no longer uses `...idColumns(...)` so the `createId` import must be added at the top of the file if not already present. Check line ~1 for existing imports — `createId` comes from `@paralleldrive/cuid2`.

Add to imports at top of schema.postgres.ts:

```ts
import { createId } from "@paralleldrive/cuid2";
```

---

## Task 10: Update schema.postgres.ts — T2 tables + sitemap tables

**Files:** Modify `server/db/schema.postgres.ts`

- [ ] **Step 1: Replace projectSnapshots** (currently lines ~463–484)

```ts
export const projectSnapshots = pgTable(
  "project_snapshots",
  {
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    validForDate: date("valid_for_date").notNull(),
    calculatedAt: timestamp("calculated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    metrics: jsonb("metrics").notNull(),
    vs30dAgo: jsonb("vs_30d_ago"),
  },
  (table) => ({
    projectDateCalcIdx: index("project_snapshots_project_date_calc_idx").on(
      table.projectId,
      table.validForDate.desc(),
      table.calculatedAt.desc(),
    ),
  }),
);
```

- [ ] **Step 2: Replace querySnapshots** (currently lines ~487–514)

```ts
export const querySnapshots = pgTable(
  "query_snapshots",
  {
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    query: text("query").notNull(),
    validForDate: date("valid_for_date").notNull(),
    calculatedAt: timestamp("calculated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    clicks: integer("clicks").notNull(),
    impressions: integer("impressions").notNull(),
    ctr: real("ctr").notNull(),
    position: real("position").notNull(),
  },
  (table) => ({
    projectDateIdx: index("query_snapshots_project_date_idx").on(
      table.projectId,
      table.validForDate.desc(),
    ),
    queryDateIdx: index("query_snapshots_query_date_idx").on(
      table.query,
      table.validForDate.desc(),
    ),
  }),
);
```

- [ ] **Step 3: Replace pageSnapshots** (currently lines ~517–549)

```ts
export const pageSnapshots = pgTable(
  "page_snapshots",
  {
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    pageId: integer("page_id").references(() => pages.id, {
      onDelete: "cascade",
    }),
    validForDate: date("valid_for_date").notNull(),
    calculatedAt: timestamp("calculated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    clicks: integer("clicks").notNull(),
    impressions: integer("impressions").notNull(),
    ctr: real("ctr").notNull(),
    position: real("position").notNull(),
    statusCode: integer("status_code"),
    renderingMode: text("rendering_mode"),
    avgCwvScore: integer("avg_cwv_score"),
  },
  (table) => ({
    projectDateIdx: index("page_snapshots_project_date_idx").on(
      table.projectId,
      table.validForDate.desc(),
    ),
    pageDateIdx: index("page_snapshots_page_date_idx").on(
      table.pageId,
      table.validForDate.desc(),
    ),
  }),
);
```

- [ ] **Step 4: Replace queryVolatilities** (currently lines ~552–577)

```ts
export const queryVolatilities = pgTable(
  "query_volatilities",
  {
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    query: text("query").notNull(),
    windowDays: integer("window_days").notNull().default(30),
    validForDate: date("valid_for_date").notNull(),
    calculatedAt: timestamp("calculated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    positionDelta: real("position_delta"),
    clicksDelta: real("clicks_delta"),
    impressionsDelta: real("impressions_delta"),
    volatilityScore: real("volatility_score"),
  },
  (table) => ({
    projectDateIdx: index("query_volatilities_project_date_idx").on(
      table.projectId,
      table.validForDate.desc(),
    ),
    queryDateIdx: index("query_volatilities_query_date_idx").on(
      table.query,
      table.validForDate.desc(),
    ),
  }),
);
```

- [ ] **Step 5: Add sitemap tables after queryVolatilities**

```ts
export const sitemapFetchEvents = pgTable(
  "sitemap_fetch_events",
  {
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    sitemapId: text("sitemap_id").notNull(),
    capturedAt: timestamp("captured_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    fetchStatus: text("fetch_status").notNull(),
    urlCount: integer("url_count"),
    newUrls: integer("new_urls"),
    removedUrls: integer("removed_urls"),
    errorMessage: text("error_message"),
  },
  (table) => ({
    projectSitemapIdx: index("sitemap_fetch_events_project_sitemap_idx").on(
      table.projectId,
      table.sitemapId,
      table.capturedAt.desc(),
    ),
  }),
);

export const sitemapUrlMembershipEvents = pgTable(
  "sitemap_url_membership_events",
  {
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    sitemapId: text("sitemap_id").notNull(),
    pageUrl: text("page_url").notNull(),
    capturedAt: timestamp("captured_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    event: text("event").notNull(),
  },
  (table) => ({
    projectSitemapIdx: index("sitemap_url_membership_project_sitemap_idx").on(
      table.projectId,
      table.sitemapId,
      table.capturedAt.desc(),
    ),
    projectUrlIdx: index("sitemap_url_membership_project_url_idx").on(
      table.projectId,
      table.pageUrl,
      table.capturedAt.desc(),
    ),
  }),
);
```

- [ ] **Step 6: Remove snapshot relations referencing dropped id columns**

Find `snapshotRelations` or any relations that reference `.id` on the T2 tables. If they exist, remove them (T2 tables have no `id` column now and no Drizzle relations are needed since they're append-only).

- [ ] **Step 7: Verify createId import exists**

Check the top of `schema.postgres.ts` for:

```ts
import { createId } from "@paralleldrive/cuid2";
```

If missing, add it. The `cwvRuns` table uses it directly for `cuid`.

---

## Task 11: Update gsc-incremental.ts

**Files:** Modify `server/workers/processors/gsc-incremental.ts`

- [ ] **Step 1: Update all three INSERT calls that wrote `page:` to use `pageUrl:` + `pageId: null`**

Find all occurrences of the pattern `page: row.keys?.[N]` in gsc-incremental.ts (3 INSERT calls for gsc_daily_page, gsc_daily_query_page, gsc_daily_page_country).

For `daily_page` INSERT (around line 175–200):

```ts
rows.map((row) => ({
  projectGscPropertyId: property.id,
  date: row.keys?.[0] || "",
  pageUrl: row.keys?.[1] || "",
  pageId: null,
  clicks: row.clicks,
  impressions: row.impressions,
  ctr: row.ctr,
  position: row.position,
})),
```

Also update the `onConflictDoUpdate` target from `gscDailyPage.page` to `gscDailyPage.pageUrl`.

For `daily_query_page` INSERT (around line 203–230):

```ts
rows.map((row) => ({
  projectGscPropertyId: property.id,
  date: row.keys?.[0] || "",
  query: row.keys?.[1] || "",
  pageUrl: row.keys?.[2] || "",
  pageId: null,
  clicks: row.clicks,
  impressions: row.impressions,
  ctr: row.ctr,
  position: row.position,
})),
```

Update conflict target: `gscDailyQueryPage.pageUrl` instead of `gscDailyQueryPage.page`.

For `daily_page_country` INSERT (around line 299–320):

```ts
rows.map((row) => ({
  projectGscPropertyId: property.id,
  date: row.keys?.[0] || "",
  pageUrl: row.keys?.[1] || "",
  pageId: null,
  country: row.keys?.[2] || "",
  clicks: row.clicks,
  impressions: row.impressions,
  ctr: row.ctr,
  position: row.position,
})),
```

Update conflict target: `gscDailyPageCountry.pageUrl` instead of `gscDailyPageCountry.page`.

---

## Task 12: Update page-status-check.ts + page-discovery.ts

**Files:** Modify `server/workers/processors/page-status-check.ts`, `server/workers/processors/page-discovery.ts`

- [ ] **Step 1: Update page-status-check.ts — status_changed event INSERT** (around line 371–383)

The `projectId` variable is in scope at line 162: `const projectId = page.projectId`.

Replace:

```ts
await db
  .insert(pageStateEvents)
  .values({
    pageId,
    eventType: "status_changed",
    metadata: {
      statusCode,
      finalUrl,
      timestamp: now.toISOString(),
      renderingMode,
    },
  })
  .execute();
```

With:

```ts
await db
  .insert(pageStateEvents)
  .values({
    pageId,
    projectId,
    statusCode,
    finalUrl,
  })
  .execute();
```

- [ ] **Step 2: Update page-status-check.ts — status_check_error event INSERT** (around line 408–418)

Replace:

```ts
await db
  .insert(pageStateEvents)
  .values({
    pageId,
    eventType: "status_check_error",
    metadata: {
      error: err.message,
      timestamp: new Date().toISOString(),
    },
  })
  .execute();
```

With:

```ts
await db
  .insert(pageStateEvents)
  .values({
    pageId,
    projectId,
    errorMessage: err.message,
  })
  .execute();
```

- [ ] **Step 3: Update page-discovery.ts — discovery event INSERT** (around line 421–431)

The `projectId` variable is in scope (used in the `pages` query above). Replace:

```ts
await db
  .insert(pageStateEvents)
  .values({
    pageId,
    eventType: "discovery",
    metadata: {
      sources: sourcesProcessed,
      discoveredAt: new Date().toISOString(),
    },
  })
  .execute();
```

With:

```ts
await db
  .insert(pageStateEvents)
  .values({
    pageId,
    projectId,
  })
  .execute();
```

---

## Task 13: Update cwv-on-discovery.ts + cwv-scheduled.ts

**Files:** Modify `server/workers/processors/cwv-on-discovery.ts`, `server/workers/processors/cwv-scheduled.ts`

- [ ] **Step 1: Update cwv-on-discovery.ts INSERT** (around line 173–187)

The `extractMetrics()` function already returns `{ lcp, fid, cls, inp, ... }`. Replace the INSERT `.values(...)`:

```ts
const cwvRun = await db
  .insert(cwvRuns)
  .values({
    pageId,
    projectId,
    device: "mobile",
    lcp: metrics.lcp ?? null,
    fid: metrics.fid ?? null,
    inp: metrics.inp ?? null,
    cls: metrics.cls ?? null,
    fcp: metrics.fcp ?? null,
    performanceScore: scores.performanceScore,
    accessibilityScore: scores.accessibilityScore,
    bestPracticesScore: scores.bestPracticesScore,
    seoScore: scores.seoScore,
  })
  .returning();
```

- [ ] **Step 2: Update cwv-on-discovery.ts log line** (around line 190)

Change:

```ts
`[cwvOnDiscovery] Stored CWV run ${cwvRun[0]?.id} for page ${pageId}`;
```

To:

```ts
`[cwvOnDiscovery] Stored CWV run ${cwvRun[0]?.cuid} for page ${pageId}`;
```

- [ ] **Step 3: Update cwv-scheduled.ts INSERT** (around line 221–235)

Same shape as cwv-on-discovery — replace `.values(...)`:

```ts
const cwvRun = await db
  .insert(cwvRuns)
  .values({
    pageId: page.id,
    projectId,
    device: "mobile",
    lcp: metrics.lcp ?? null,
    fid: metrics.fid ?? null,
    inp: metrics.inp ?? null,
    cls: metrics.cls ?? null,
    fcp: metrics.fcp ?? null,
    performanceScore: scores.performanceScore,
    accessibilityScore: scores.accessibilityScore,
    bestPracticesScore: scores.bestPracticesScore,
    seoScore: scores.seoScore,
  })
  .returning();
```

- [ ] **Step 4: Update cwv-scheduled.ts log line** (around line 238)

Change:

```ts
`[cwvScheduled] Stored CWV run ${cwvRun[0]?.id} for page ${page.id}`;
```

To:

```ts
`[cwvScheduled] Stored CWV run ${cwvRun[0]?.cuid} for page ${page.id}`;
```

---

## Task 14: Update t2-derive.ts

**Files:** Modify `server/workers/processors/t2-derive.ts`

This is the most complex worker update — 4 INSERTs, 4 DELETEs, and 1 CWV aggregation query.

- [ ] **Step 1: Fix CWV aggregation query** (around lines 99–130)

The query currently uses JSONB extraction. Replace the `.select({ ... })` block:

```ts
const result = await db
  .select({
    avgLcp: sql<number>`COALESCE(AVG(${cwvRuns.lcp}), null)`.mapWith((val) =>
      val ? parseFloat(val) : undefined,
    ),
    avgFid: sql<number>`COALESCE(AVG(${cwvRuns.fid}), null)`.mapWith((val) =>
      val ? parseFloat(val) : undefined,
    ),
    avgCls: sql<number>`COALESCE(AVG(${cwvRuns.cls}), null)`.mapWith((val) =>
      val ? parseFloat(val) : undefined,
    ),
    avgInp: sql<number>`COALESCE(AVG(${cwvRuns.inp}), null)`.mapWith((val) =>
      val ? parseFloat(val) : undefined,
    ),
    avgPerformanceScore:
      sql<number>`COALESCE(AVG(${cwvRuns.performanceScore}), null)`.mapWith(
        (val) => (val ? parseInt(val) : undefined),
      ),
  })
  .from(cwvRuns)
  .where(
    and(
      eq(cwvRuns.projectId, projectId),
      gte(cwvRuns.capturedAt, thirtyDaysAgo),
      lte(cwvRuns.capturedAt, beforeDate),
    ),
  );
```

- [ ] **Step 2: Fix projectSnapshots DELETE** (around line 521–528)

Change `projectSnapshots.date` → `projectSnapshots.validForDate`:

```ts
await db
  .delete(projectSnapshots)
  .where(
    and(
      eq(projectSnapshots.projectId, projectId),
      eq(projectSnapshots.validForDate, beforeDate),
    ),
  );
```

- [ ] **Step 3: Fix projectSnapshots INSERT** (around lines 530–554)

Replace `.values({ ... })`:

```ts
const projectSnapshot = await db
  .insert(projectSnapshots)
  .values({
    projectId,
    validForDate: beforeDate,
    metrics: {
      clicks: projectAggs.clicks,
      impressions: projectAggs.impressions,
      ctr: projectAggs.ctr,
      position: projectAggs.position,
      avg_lcp: cwvAvgs.avgLcp,
      avg_fid: cwvAvgs.avgFid,
      avg_cls: cwvAvgs.avgCls,
      avg_inp: cwvAvgs.avgInp,
      performance_score: cwvAvgs.avgPerformanceScore,
    },
    vs30dAgo: {
      delta_clicks: deltas.deltaClicks,
      delta_ctr: deltas.deltaCtr,
      delta_performance: deltas.deltaPerformance,
      change_percent: deltas.changePercent,
    },
  })
  .returning();
```

- [ ] **Step 4: Fix return value referencing dropped id** (around line 796)

Change `projectSnapshot[0]?.id` → `projectSnapshot[0]?.projectId` (projectId is a reliable identifier since id was dropped):

```ts
return {
  status: "success",
  projectId,
  projectSnapshotProjectId: projectSnapshot[0]?.projectId,
  querySnapshotsCount: querySnapshotsInserted,
  pageSnapshotsCount: pageSnapshotsInserted,
  queryVolatilitiesCount: queryVolatilitiesInserted,
```

- [ ] **Step 5: Fix querySnapshots DELETE** (around line 577–584)

```ts
await db
  .delete(querySnapshots)
  .where(
    and(
      eq(querySnapshots.projectId, projectId),
      eq(querySnapshots.validForDate, beforeDate),
    ),
  );
```

- [ ] **Step 6: Fix querySnapshots INSERT** (around line 608–618)

Remove `trend30d` and `volatilityScore`. Also remove the three local variables `trendChangePercent`, `trend`, and the `calculateTrend()` call for query snapshots (lines ~594–606) — they become unused. Replace `.values({ ... })`:

```ts
await db.insert(querySnapshots).values({
  projectId,
  validForDate: beforeDate,
  query: queryData.query,
  clicks: queryData.clicks,
  impressions: queryData.impressions,
  ctr: queryData.ctr,
  position: queryData.position,
});
```

- [ ] **Step 7: Fix pageSnapshots DELETE** (around line 644–651)

```ts
await db
  .delete(pageSnapshots)
  .where(
    and(
      eq(pageSnapshots.projectId, projectId),
      eq(pageSnapshots.validForDate, beforeDate),
    ),
  );
```

- [ ] **Step 8: Fix pageSnapshots INSERT** (around line 675–685)

Remove `trend30d`, `volatilityScore`. Also remove `trendChangePercent`, `trend`, and the `calculateTrend()` call for page snapshots (lines ~661–673) — they become unused. Replace `.values({ ... })`:

```ts
await db.insert(pageSnapshots).values({
  projectId,
  pageId: null,
  validForDate: beforeDate,
  clicks: pageData.clicks,
  impressions: pageData.impressions,
  ctr: pageData.ctr,
  position: pageData.position,
});
```

- [ ] **Step 9: Fix queryVolatilities DELETE** (around line 708–715)

```ts
await db
  .delete(queryVolatilities)
  .where(
    and(
      eq(queryVolatilities.projectId, projectId),
      eq(queryVolatilities.validForDate, beforeDate),
    ),
  );
```

- [ ] **Step 10: Fix queryVolatilities INSERT** (around lines 745–753)

Replace the entire INSERT including removing the old `stabilityScore` calculation (the `volatilityScore` variable from line ~592 is the correct value). Replace:

```ts
await db.insert(queryVolatilities).values({
  projectId,
  validForDate: beforeDate,
  query: queryData.query,
  windowDays: 30,
  positionDelta: positionChanges,
  clicksDelta: clickVariance,
  impressionsDelta: 0,
  volatilityScore,
});
```

Also remove the `stabilityScore` local variable declaration (lines ~740–743) since it is now unused.

---

## Task 15: Drop DB, run migrations, TypeScript check

- [ ] **Step 1: Drop and recreate rankheld_aio**

```bash
docker exec databases-postgres-1 psql -U adonisjs -c "DROP DATABASE IF EXISTS rankheld_aio;" 2>&1
docker exec databases-postgres-1 psql -U adonisjs -c "CREATE DATABASE rankheld_aio;" 2>&1
```

Expected: `DROP DATABASE`, then `CREATE DATABASE`.

- [ ] **Step 2: Run migrations**

```bash
pnpm run db:migrate
```

Expected output ends with `postgres migrations applied`. There will be harmless `WARNING` notices (truncated FK names, TIMESTAMPTZ hints). Any `ERROR` or `DrizzleQueryError` means a SQL mistake in a migration file — fix and retry.

- [ ] **Step 3: Verify hypertables**

```bash
docker exec databases-postgres-1 psql -U adonisjs -d rankheld_aio -c "SELECT hypertable_name FROM timescaledb_information.hypertables ORDER BY hypertable_name;" 2>&1 | grep -v WARNING
```

Expected: 9 hypertables listed:

```
gsc_daily
gsc_daily_country
gsc_daily_page
gsc_daily_page_country
gsc_daily_query
gsc_daily_query_country
gsc_daily_query_page
page_state_events
cwv_runs
page_snapshots
project_snapshots
query_snapshots
query_volatilities
sitemap_fetch_events
sitemap_url_membership_events
```

- [ ] **Step 4: TypeScript check**

```bash
pnpm tsc --noEmit -p tsconfig.json 2>&1 | grep -E "server/db/|server/workers/"
```

Expected: zero lines of output (no errors in db/ or workers/ files).

---

## Task 16: Commit

- [ ] **Step 1: Stage and commit**

```bash
git add server/db/migrations/postgres/ server/db/schema.postgres.ts server/workers/processors/
git commit -m "feat(db): full spec realignment — hypertables, typed columns, T2 restructure

Rewrites migrations 0002-0006 in-place and adds 0007 to bring all
time-series tables to spec shape:

- gsc_daily + gsc_daily_query: hypertables with 30d compression
- gsc_daily_page family: page→page_url + nullable page_id FK
- page_state_events: typed columns (statusCode/finalUrl/errorMessage),
  project_id, captured_at; hypertable with 30d compression
- cwv_runs: drop bigserial id + metrics jsonb; typed lcp/fid/inp/cls/fcp
  columns + device; hypertable with 90d compression
- T2 tables (x4): drop id/cuid/timestamps; valid_for_date + calculated_at;
  query_volatilities renamed to positionDelta/clicksDelta/impressionsDelta/
  volatilityScore; all 4 hypertables with 90d compression
- sitemap_fetch_events + sitemap_url_membership_events: new hypertables
- schema.postgres.ts + 6 workers updated to match

Co-Authored-By: Claude Sonnet 4.6 <noreply@anthropic.com>"
```

---

## Post-Step: Snapshot reconciliation (run after commit)

The Drizzle meta snapshots (0003–0006 JSON files) are stale after the in-place rewrites. They don't affect `pnpm db:migrate` but will cause noise in `drizzle-kit generate` diffs.

To fix, after the commit above:

```bash
# This shows the drift between old snapshots and new schema as a generated migration
pnpm exec drizzle-kit generate --name=snapshot-reconcile
# Review the output: if the generated 0008_snapshot-reconcile.sql matches your changes, good
# Delete the SQL file, keep the snapshot it generated
rm server/db/migrations/postgres/0008_snapshot-reconcile.sql
# Remove the 0008 entry drizzle-kit added to _journal.json (it references the deleted file)
# Edit _journal.json to remove the idx=8 entry
# Run drizzle-kit check to verify
pnpm exec drizzle-kit check
```

This is a housekeeping step — future `drizzle-kit generate` calls work correctly after it.
