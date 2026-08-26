-- Daily OnPage rollup: one row per project per day.
--
-- Why this table exists at all: the OnPage board needs a 28-day series for
-- page inventory, HTTP status split, Core Web Vitals and sitemap coverage, and
-- nothing could serve it. `project_snapshots.metrics` carries only GSC and CWV
-- averages and is written by a MONTHLY cron. The raw history does exist —
-- page_state_events, cwv_runs, sitemap_url_membership_events — but
-- `recordPageStatusEvent` inserts on every check, so replaying it per request
-- is an unbounded scan across the very tables whose chunk count already
-- produced TimescaleDB `53200 Out of memory`.
--
-- DELIBERATELY NOT A HYPERTABLE, unlike project_snapshots and the gsc_daily_*
-- family. One row per project per day is ~365 rows per project per year; a
-- hundred projects make 36.500. Chunking that adds chunks for a query to scan
-- and buys nothing, and the number of chunks touched is exactly the thing that
-- has to stay small here. If this table ever grows a per-page or per-hour
-- dimension, revisit — until then, leave it as an ordinary table.
CREATE TABLE IF NOT EXISTS "onpage_daily" (
  "project_id" integer NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
  "valid_for_date" date NOT NULL,
  "calculated_at" timestamptz NOT NULL DEFAULT now(),
  "pages_live" integer NOT NULL DEFAULT 0,
  "pages_pending" integer NOT NULL DEFAULT 0,
  "pages_unreachable" integer NOT NULL DEFAULT 0,
  "http_2xx" integer NOT NULL DEFAULT 0,
  "http_3xx" integer NOT NULL DEFAULT 0,
  "http_4xx" integer NOT NULL DEFAULT 0,
  "http_5xx" integer NOT NULL DEFAULT 0,
  "http_unknown" integer NOT NULL DEFAULT 0,
  -- Counts, not a percentage: the share is a read-time division and must keep
  -- its denominator, so "71 %" can never hide "5 of 7 pages measured".
  "cwv_good" integer NOT NULL DEFAULT 0,
  "cwv_total" integer NOT NULL DEFAULT 0,
  "sitemap_covered" integer NOT NULL DEFAULT 0,
  "sitemap_missing" integer NOT NULL DEFAULT 0,
  "sitemap_orphaned" integer NOT NULL DEFAULT 0,
  CONSTRAINT "onpage_daily_project_date_pk"
    PRIMARY KEY ("project_id", "valid_for_date")
);

-- The read path is always "this project, this window, newest first".
CREATE INDEX IF NOT EXISTS "onpage_daily_project_date_idx"
  ON "onpage_daily" ("project_id", "valid_for_date" DESC);
