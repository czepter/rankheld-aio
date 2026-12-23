-- History of a SERP unit's cadence. `serp_keywords.fetch_frequency` only holds
-- the current value, so past days were judged by it. Additive and re-runnable.
-- No backfill: earlier switches were not recorded.
CREATE TABLE IF NOT EXISTS "serp_keyword_frequency_changes" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"serp_keyword_id" integer NOT NULL,
	"previous_frequency" text NOT NULL,
	"fetch_frequency" text NOT NULL,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "serp_keyword_frequency_changes" ADD CONSTRAINT "serp_keyword_frequency_changes_unit_fk" FOREIGN KEY ("serp_keyword_id") REFERENCES "public"."serp_keywords"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "serp_keyword_frequency_changes_unit_idx" ON "serp_keyword_frequency_changes" USING btree ("serp_keyword_id","changed_at");
