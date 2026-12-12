CREATE TABLE "ga_daily_landing_page" (
	"project_ga_property_id" integer NOT NULL,
	"date" date NOT NULL,
	"host" text NOT NULL,
	"landing_path" text NOT NULL,
	"page_id" integer,
	"sessions" integer NOT NULL,
	"active_users" integer NOT NULL,
	"engaged_sessions" integer NOT NULL,
	"key_events" integer NOT NULL,
	"revenue" numeric(18, 4) NOT NULL,
	"fetched_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ga_daily_landing_page" ADD CONSTRAINT "ga_daily_landing_page_project_ga_property_id_project_ga_properties_id_fk" FOREIGN KEY ("project_ga_property_id") REFERENCES "public"."project_ga_properties"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "ga_daily_landing_page" ADD CONSTRAINT "ga_daily_landing_page_page_id_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."pages"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "ga_daily_landing_page_unique" ON "ga_daily_landing_page" USING btree ("project_ga_property_id","date","host","landing_path");
--> statement-breakpoint
CREATE INDEX "ga_daily_landing_page_page_idx" ON "ga_daily_landing_page" USING btree ("project_ga_property_id","page_id","date");
--> statement-breakpoint
-- page_id alone: deleting a page sets it to null here.
CREATE INDEX "ga_daily_landing_page_page_id_idx" ON "ga_daily_landing_page" USING btree ("page_id");
--> statement-breakpoint
SELECT create_hypertable('ga_daily_landing_page', 'date', chunk_time_interval => INTERVAL '7 days', if_not_exists => TRUE);
--> statement-breakpoint
ALTER TABLE ga_daily_landing_page SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'project_ga_property_id',
  timescaledb.compress_orderby = 'date DESC, host, landing_path'
);
--> statement-breakpoint
SELECT add_compression_policy('ga_daily_landing_page', INTERVAL '30 days', if_not_exists => TRUE);
