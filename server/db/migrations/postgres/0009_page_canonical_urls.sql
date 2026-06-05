ALTER TABLE "pages" ADD COLUMN "canonical_url" text;
--> statement-breakpoint
ALTER TABLE "page_state_events" ADD COLUMN "canonical_url" text;
