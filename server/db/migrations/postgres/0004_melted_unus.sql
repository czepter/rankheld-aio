CREATE TABLE "pages" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"cuid" text NOT NULL,
	"project_id" integer NOT NULL,
	"url" text NOT NULL,
	"last_seen_date" date,
	"rendering_mode" text,
	"status_code" integer,
	"last_status_check_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "pages_cuid_unique" UNIQUE("cuid")
);
--> statement-breakpoint
CREATE TABLE "page_state_events" (
	"page_id" integer NOT NULL,
	"project_id" integer NOT NULL,
	"captured_at" timestamp with time zone DEFAULT now() NOT NULL,
	"status_code" integer,
	"redirect_chain" jsonb,
	"final_url" text,
	"error_message" text
);
--> statement-breakpoint
ALTER TABLE "pages" ADD CONSTRAINT "pages_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
-- FK from gsc_daily_page* page_id to pages.id (deferred to here because pages is created in this migration)
ALTER TABLE "gsc_daily_page" ADD CONSTRAINT "gsc_daily_page_page_id_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."pages"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "gsc_daily_query_page" ADD CONSTRAINT "gsc_daily_query_page_page_id_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."pages"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "gsc_daily_page_country" ADD CONSTRAINT "gsc_daily_page_country_page_id_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."pages"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "page_state_events" ADD CONSTRAINT "page_state_events_page_id_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."pages"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "page_state_events" ADD CONSTRAINT "page_state_events_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "pages_unique" ON "pages" USING btree ("project_id","url");
--> statement-breakpoint
CREATE INDEX "pages_project_status_check_idx" ON "pages" USING btree ("project_id","last_status_check_at");
--> statement-breakpoint
CREATE INDEX "pages_project_rendering_idx" ON "pages" USING btree ("project_id","rendering_mode");
--> statement-breakpoint
SELECT create_hypertable('page_state_events', 'captured_at', chunk_time_interval => INTERVAL '7 days', if_not_exists => TRUE);
--> statement-breakpoint
ALTER TABLE page_state_events SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'page_id',
  timescaledb.compress_orderby = 'captured_at DESC'
);
--> statement-breakpoint
SELECT add_compression_policy('page_state_events', INTERVAL '30 days', if_not_exists => TRUE);
--> statement-breakpoint
CREATE INDEX "page_state_events_page_captured_idx" ON "page_state_events" USING btree ("page_id","captured_at" DESC);
