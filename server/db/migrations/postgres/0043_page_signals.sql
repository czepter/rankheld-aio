ALTER TABLE "pages" ADD COLUMN "meta_description" text;--> statement-breakpoint
ALTER TABLE "pages" ADD COLUMN "h1_count" smallint;--> statement-breakpoint
ALTER TABLE "pages" ADD COLUMN "h1_texts" jsonb;--> statement-breakpoint
ALTER TABLE "pages" ADD COLUMN "heading_sequence" text;--> statement-breakpoint
ALTER TABLE "pages" ADD COLUMN "word_count" integer;--> statement-breakpoint
ALTER TABLE "pages" ADD COLUMN "content_hash" text;--> statement-breakpoint
ALTER TABLE "pages" ADD COLUMN "image_count" integer;--> statement-breakpoint
ALTER TABLE "pages" ADD COLUMN "images_missing_alt" integer;--> statement-breakpoint
ALTER TABLE "pages" ADD COLUMN "canonical_header" text;--> statement-breakpoint
ALTER TABLE "pages" ADD COLUMN "internal_link_count" integer;--> statement-breakpoint
ALTER TABLE "pages" ADD COLUMN "external_link_count" integer;--> statement-breakpoint
ALTER TABLE "pages" ADD COLUMN "html_truncated" boolean;--> statement-breakpoint
ALTER TABLE "pages" ADD COLUMN "response_time_ms" integer;--> statement-breakpoint
ALTER TABLE "pages" ADD COLUMN "content_type" text;--> statement-breakpoint
ALTER TABLE "pages" ADD COLUMN "content_bytes" integer;--> statement-breakpoint
ALTER TABLE "page_state_events" ADD COLUMN "response_time_ms" integer;--> statement-breakpoint
ALTER TABLE "page_state_events" ADD COLUMN "word_count" integer;