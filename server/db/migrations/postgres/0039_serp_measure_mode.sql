-- Measure mode per tracked keyword and the "be sure" chain.
--
-- A query is one request to Google through DataForSEO, a measurement is the
-- stored result of a unit for one day. In mode 'be_sure' a chain collects up to
-- three queries and exactly one of them becomes the measurement of the day.
--
-- Hand-written like 0038: drizzle-kit generate cannot be used here (meta/ holds
-- snapshots only up to 0006). No backfill: existing tracking rows take the
-- column default 'once', past days have no chain and stay plain measurements.
-- Plain tables, not hypertables: a unique index on provider_task_id would have
-- to include the partition column, and the volume is at most three rows per
-- unit and measured day.
ALTER TABLE "tracked_keywords"
  ADD COLUMN IF NOT EXISTS "measure_mode" text NOT NULL DEFAULT 'once'
    CONSTRAINT "tracked_keywords_measure_mode_check"
    CHECK ("measure_mode" IN ('once', 'be_sure'));

CREATE TABLE IF NOT EXISTS "serp_measurement_chains" (
  "id" bigserial PRIMARY KEY,
  "serp_keyword_id" integer NOT NULL REFERENCES "serp_keywords"("id") ON DELETE CASCADE,
  "date" date NOT NULL,
  "state" text NOT NULL DEFAULT 'collecting',
  "outcome" text,
  "stop_reason" text,
  "final_seq" smallint,
  "started_at" timestamp with time zone NOT NULL,
  "deadline_at" timestamp with time zone NOT NULL,
  "next_check_at" timestamp with time zone NOT NULL,
  "finalized_at" timestamp with time zone,
  CONSTRAINT "serp_measurement_chains_state_check"
    CHECK ("state" IN ('collecting', 'finalized')),
  CONSTRAINT "serp_measurement_chains_outcome_check"
    CHECK ("outcome" IS NULL OR "outcome" IN (
      'agreed', 'median', 'unresolved', 'single', 'degraded', 'no_result',
      'not_started'
    )),
  CONSTRAINT "serp_measurement_chains_stop_reason_check"
    CHECK ("stop_reason" IS NULL OR "stop_reason" IN (
      'completed', 'deadline', 'budget', 'mode_changed'
    ))
);

CREATE UNIQUE INDEX IF NOT EXISTS "serp_measurement_chains_unit_date_unique"
  ON "serp_measurement_chains" ("serp_keyword_id", "date");
CREATE INDEX IF NOT EXISTS "serp_measurement_chains_next_check_idx"
  ON "serp_measurement_chains" ("next_check_at")
  WHERE "state" = 'collecting';

CREATE TABLE IF NOT EXISTS "serp_measurement_queries" (
  "id" bigserial PRIMARY KEY,
  "chain_id" bigint NOT NULL REFERENCES "serp_measurement_chains"("id") ON DELETE CASCADE,
  "seq" smallint NOT NULL,
  "status" text NOT NULL DEFAULT 'pending',
  "provider_task_id" text,
  "dispatched_at" timestamp with time zone,
  "crawled_at" timestamp with time zone,
  "received_at" timestamp with time zone,
  "depth_requested" integer,
  "depth_fetched" integer,
  "error_code" text,
  "cost_usd" double precision,
  "raw_storage_key" text,
  "positions" jsonb,
  "payload" jsonb,
  CONSTRAINT "serp_measurement_queries_seq_check"
    CHECK ("seq" BETWEEN 1 AND 3),
  CONSTRAINT "serp_measurement_queries_status_check"
    CHECK ("status" IN ('pending', 'ok', 'partial', 'empty', 'failed')),
  CONSTRAINT "serp_measurement_queries_error_code_check"
    CHECK ("error_code" IS NULL OR "error_code" IN (
      'timeout', 'rate_limited', 'captcha_or_blocked', 'provider_error',
      'empty_response', 'parse_error', 'unknown'
    ))
);

CREATE UNIQUE INDEX IF NOT EXISTS "serp_measurement_queries_chain_seq_unique"
  ON "serp_measurement_queries" ("chain_id", "seq");
CREATE UNIQUE INDEX IF NOT EXISTS "serp_measurement_queries_provider_task_unique"
  ON "serp_measurement_queries" ("provider_task_id")
  WHERE "provider_task_id" IS NOT NULL;
