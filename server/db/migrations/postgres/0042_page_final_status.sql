ALTER TABLE "pages" ADD COLUMN "final_status_code" integer;--> statement-breakpoint
ALTER TABLE "pages" ADD COLUMN "final_url" text;--> statement-breakpoint
ALTER TABLE "pages" ADD COLUMN "redirect_count" smallint;--> statement-breakpoint
ALTER TABLE "pages" ADD COLUMN "x_robots_tag" text;--> statement-breakpoint
ALTER TABLE "pages" ADD COLUMN "signals_checked_at" timestamp;--> statement-breakpoint
ALTER TABLE "page_state_events" ADD COLUMN "final_status_code" integer;--> statement-breakpoint
ALTER TABLE "page_state_events" ADD COLUMN "redirect_count" smallint;--> statement-breakpoint
ALTER TABLE "page_state_events" ADD COLUMN "x_robots_tag" text;
