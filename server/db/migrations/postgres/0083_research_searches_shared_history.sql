-- One history table for every research kind (RANKH-52): `label` is what the
-- list shows, `last_opened_at` becomes `last_run_at` (the time of the latest
-- run of the same search).
ALTER TABLE "research_searches" RENAME COLUMN "last_opened_at" TO "last_run_at";--> statement-breakpoint
ALTER TABLE "research_searches" ADD COLUMN "label" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER INDEX "research_searches_project_kind_opened_idx" RENAME TO "research_searches_project_kind_run_idx";--> statement-breakpoint
UPDATE "research_searches" SET "label" = COALESCE((SELECT string_agg(seed, ', ') FROM jsonb_array_elements_text("params"->'seeds') AS seed), '') WHERE "kind" = 'keyword_ideas' AND jsonb_typeof("params"->'seeds') = 'array';
