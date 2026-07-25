ALTER TABLE "serp_task_log" ADD COLUMN IF NOT EXISTS "abandoned_at" timestamp with time zone;
--> statement-breakpoint
DROP INDEX IF EXISTS "serp_task_log_open_idx";
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "serp_task_log_open_idx"
  ON "serp_task_log" ("enqueued_at")
  WHERE "retrieved_at" IS NULL AND "abandoned_at" IS NULL;
