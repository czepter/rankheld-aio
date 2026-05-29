-- Sitemap event hypertables for time-travel queries (Phase 6+)
-- Writers: sitemap sync workers (not yet implemented)

CREATE TABLE "sitemap_fetch_events" (
	"project_id" integer NOT NULL,
	"sitemap_id" text NOT NULL,
	"captured_at" timestamp with time zone DEFAULT now() NOT NULL,
	"fetch_status" text NOT NULL,
	"url_count" integer,
	"new_urls" integer,
	"removed_urls" integer,
	"error_message" text
);
--> statement-breakpoint
CREATE TABLE "sitemap_url_membership_events" (
	"project_id" integer NOT NULL,
	"sitemap_id" text NOT NULL,
	"page_url" text NOT NULL,
	"captured_at" timestamp with time zone DEFAULT now() NOT NULL,
	"event" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sitemap_fetch_events" ADD CONSTRAINT "sitemap_fetch_events_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "sitemap_url_membership_events" ADD CONSTRAINT "sitemap_url_membership_events_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
SELECT create_hypertable('sitemap_fetch_events', 'captured_at', chunk_time_interval => INTERVAL '7 days', if_not_exists => TRUE);
--> statement-breakpoint
SELECT create_hypertable('sitemap_url_membership_events', 'captured_at', chunk_time_interval => INTERVAL '7 days', if_not_exists => TRUE);
--> statement-breakpoint
CREATE INDEX "sitemap_fetch_events_project_sitemap_idx" ON "sitemap_fetch_events" USING btree ("project_id","sitemap_id","captured_at" DESC);
--> statement-breakpoint
CREATE INDEX "sitemap_url_membership_project_sitemap_idx" ON "sitemap_url_membership_events" USING btree ("project_id","sitemap_id","captured_at" DESC);
--> statement-breakpoint
CREATE INDEX "sitemap_url_membership_project_url_idx" ON "sitemap_url_membership_events" USING btree ("project_id","page_url","captured_at" DESC);
