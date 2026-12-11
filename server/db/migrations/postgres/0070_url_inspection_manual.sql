ALTER TABLE "page_inspection_events" ADD COLUMN "source" text DEFAULT 'schedule' NOT NULL;
--> statement-breakpoint
ALTER TABLE "page_inspection_events" ADD COLUMN "requested_by" text;
--> statement-breakpoint
ALTER TABLE "page_inspection_events" ADD COLUMN "referring_sitemaps" jsonb;
--> statement-breakpoint
ALTER TABLE "page_inspection_events" ADD COLUMN "referring_urls" jsonb;
--> statement-breakpoint
ALTER TABLE "page_inspection_events" ADD COLUMN "mobile_usability" jsonb;
--> statement-breakpoint
ALTER TABLE "page_inspection_events" ADD COLUMN "inspection_link" text;
--> statement-breakpoint
ALTER TABLE "page_inspection_events" ADD COLUMN "changed_fields" text[] DEFAULT '{}'::text[] NOT NULL;
--> statement-breakpoint
ALTER TABLE "page_inspection_events" ADD COLUMN "raw" jsonb;
--> statement-breakpoint
ALTER TABLE "project_gsc_properties" ADD COLUMN "url_inspection_recheck" boolean DEFAULT true NOT NULL;
