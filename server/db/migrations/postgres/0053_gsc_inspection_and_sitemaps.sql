CREATE TABLE "page_inspection_events" (
	"page_id" integer NOT NULL,
	"project_id" integer NOT NULL,
	"captured_at" timestamp with time zone DEFAULT now() NOT NULL,
	"verdict" text,
	"coverage_state" text,
	"indexing_state" text,
	"robots_txt_state" text,
	"page_fetch_state" text,
	"google_canonical" text,
	"user_canonical" text,
	"last_crawl_time" timestamp with time zone,
	"crawled_as" text,
	"rich_results_verdict" text,
	"rich_result_issues" jsonb,
	"error_message" text
);
--> statement-breakpoint
CREATE TABLE "gsc_sitemap_events" (
	"project_id" integer NOT NULL,
	"gsc_property_id" integer NOT NULL,
	"path" text NOT NULL,
	"captured_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_submitted" timestamp with time zone,
	"last_downloaded" timestamp with time zone,
	"is_pending" boolean,
	"is_sitemaps_index" boolean,
	"errors" integer DEFAULT 0 NOT NULL,
	"warnings" integer DEFAULT 0 NOT NULL,
	"submitted_urls" integer
);
--> statement-breakpoint
ALTER TABLE "page_inspection_events" ADD CONSTRAINT "page_inspection_events_page_id_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."pages"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "page_inspection_events" ADD CONSTRAINT "page_inspection_events_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "gsc_sitemap_events" ADD CONSTRAINT "gsc_sitemap_events_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "gsc_sitemap_events" ADD CONSTRAINT "gsc_sitemap_events_gsc_property_id_project_gsc_properties_id_fk" FOREIGN KEY ("gsc_property_id") REFERENCES "public"."project_gsc_properties"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
SELECT create_hypertable('page_inspection_events', 'captured_at', chunk_time_interval => INTERVAL '7 days', if_not_exists => TRUE);
--> statement-breakpoint
SELECT create_hypertable('gsc_sitemap_events', 'captured_at', chunk_time_interval => INTERVAL '7 days', if_not_exists => TRUE);
--> statement-breakpoint
ALTER TABLE page_inspection_events SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'project_id, page_id',
  timescaledb.compress_orderby = 'captured_at DESC'
);
--> statement-breakpoint
SELECT add_compression_policy('page_inspection_events', INTERVAL '30 days', if_not_exists => TRUE);
--> statement-breakpoint
CREATE INDEX "page_inspection_events_page_captured_idx" ON "page_inspection_events" USING btree ("page_id","captured_at" DESC);
--> statement-breakpoint
CREATE INDEX "page_inspection_events_project_captured_idx" ON "page_inspection_events" USING btree ("project_id","captured_at" DESC);
--> statement-breakpoint
CREATE INDEX "gsc_sitemap_events_property_path_captured_idx" ON "gsc_sitemap_events" USING btree ("gsc_property_id","path","captured_at" DESC);
--> statement-breakpoint
CREATE INDEX "gsc_sitemap_events_project_captured_idx" ON "gsc_sitemap_events" USING btree ("project_id","captured_at" DESC);
