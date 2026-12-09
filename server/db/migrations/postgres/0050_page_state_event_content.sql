ALTER TABLE "page_state_events" ADD COLUMN "meta_description" text;--> statement-breakpoint
ALTER TABLE "page_state_events" ADD COLUMN "h1_texts" jsonb;--> statement-breakpoint
ALTER TABLE "page_state_events" ADD COLUMN "images_missing_alt" integer;--> statement-breakpoint
ALTER TABLE "page_state_events" ADD COLUMN "content_hash" text;--> statement-breakpoint
ALTER TABLE "page_state_events" ADD COLUMN "main_word_count" integer;--> statement-breakpoint
ALTER TABLE "page_state_events" ADD COLUMN "content_internal_link_count" integer;--> statement-breakpoint
ALTER TABLE "page_state_events" ADD COLUMN "frame_hash" text;--> statement-breakpoint
ALTER TABLE "page_state_events" ADD COLUMN "frame_internal_link_count" integer;--> statement-breakpoint
ALTER TABLE "page_state_events" ADD COLUMN "extraction_version" smallint;
