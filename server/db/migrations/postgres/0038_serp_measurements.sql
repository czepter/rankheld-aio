-- Per-measurement diagnostics for the SERP pipeline: one row per technical unit
-- (serp_keywords) and UTC day, recording WHETHER and HOW DEEP the unit was
-- measured. Without it "keyword not found" and "keyword not measured" are the
-- same absent row in serp_rankings.
--
-- Position / found_url are deliberately NOT columns: a unit is shared by every
-- project tracking the term, so the own position only exists relative to a
-- project domain and is derived at read time from serp_rankings.items.
--
-- No backfill. A serp_rankings row without a serp_measurements row is read as
-- status 'unknown_legacy' (measured before diagnostics existed); 'unknown_legacy'
-- is part of the allowed set for rows that need to be marked that way explicitly.
CREATE TABLE IF NOT EXISTS "serp_measurements" (
  "id" bigserial PRIMARY KEY,
  "serp_keyword_id" integer NOT NULL REFERENCES "serp_keywords"("id") ON DELETE CASCADE,
  "date" date NOT NULL,
  "status" text NOT NULL,
  "depth_requested" integer NOT NULL,
  "depth_fetched" integer,
  "pages_requested" integer NOT NULL,
  "pages_ok" integer NOT NULL,
  "failed_pages" integer[] NOT NULL DEFAULT '{}',
  "provider" text NOT NULL DEFAULT 'dataforseo',
  "provider_task_id" text,
  "error_code" text,
  "error_message" text,
  "retry_count" integer NOT NULL DEFAULT 0,
  "started_at" timestamp with time zone NOT NULL,
  "finished_at" timestamp with time zone NOT NULL,
  "serp_features" jsonb,
  CONSTRAINT "serp_measurements_status_check"
    CHECK ("status" IN ('ok', 'partial', 'failed', 'empty', 'unknown_legacy')),
  CONSTRAINT "serp_measurements_error_code_check"
    CHECK ("error_code" IS NULL OR "error_code" IN (
      'timeout', 'rate_limited', 'captcha_or_blocked', 'provider_error',
      'empty_response', 'parse_error', 'unknown'
    ))
);

CREATE UNIQUE INDEX IF NOT EXISTS "serp_measurements_unit_date_unique"
  ON "serp_measurements" ("serp_keyword_id", "date");
CREATE INDEX IF NOT EXISTS "serp_measurements_date_idx"
  ON "serp_measurements" ("date");
