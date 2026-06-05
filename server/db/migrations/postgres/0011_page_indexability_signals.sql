ALTER TABLE "pages" ADD COLUMN "meta_robots" text;
--> statement-breakpoint
ALTER TABLE "pages" ADD COLUMN "robots_blocked" boolean;
--> statement-breakpoint
ALTER TABLE "page_state_events" ADD COLUMN "meta_robots" text;
--> statement-breakpoint
ALTER TABLE "page_state_events" ADD COLUMN "robots_blocked" boolean;
