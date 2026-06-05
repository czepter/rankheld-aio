CREATE TABLE "unassigned_keyword_daily" (
	"project_id" integer NOT NULL,
	"project_gsc_property_id" integer NOT NULL,
	"date" date NOT NULL,
	"country" text DEFAULT 'all' NOT NULL,
	"clicks" integer NOT NULL,
	"impressions" integer NOT NULL,
	"ctr" real NOT NULL,
	"position" real,
	"calculated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "unassigned_keyword_page_daily" (
	"project_id" integer NOT NULL,
	"project_gsc_property_id" integer NOT NULL,
	"date" date NOT NULL,
	"page_url" text NOT NULL,
	"page_id" integer,
	"clicks" integer NOT NULL,
	"impressions" integer NOT NULL,
	"ctr" real NOT NULL,
	"position" real,
	"calculated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "query_snapshots" ALTER COLUMN "position" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "unassigned_keyword_daily" ADD CONSTRAINT "unassigned_keyword_daily_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "unassigned_keyword_daily" ADD CONSTRAINT "unassigned_keyword_daily_project_gsc_property_id_project_gsc_properties_id_fk" FOREIGN KEY ("project_gsc_property_id") REFERENCES "public"."project_gsc_properties"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "unassigned_keyword_page_daily" ADD CONSTRAINT "unassigned_keyword_page_daily_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "unassigned_keyword_page_daily" ADD CONSTRAINT "unassigned_keyword_page_daily_project_gsc_property_id_project_gsc_properties_id_fk" FOREIGN KEY ("project_gsc_property_id") REFERENCES "public"."project_gsc_properties"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "unassigned_keyword_page_daily" ADD CONSTRAINT "unassigned_keyword_page_daily_page_id_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."pages"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "unassigned_keyword_daily_unique" ON "unassigned_keyword_daily" USING btree ("project_gsc_property_id","date","country");
--> statement-breakpoint
CREATE UNIQUE INDEX "unassigned_keyword_page_daily_unique" ON "unassigned_keyword_page_daily" USING btree ("project_gsc_property_id","date","page_url");
--> statement-breakpoint
SELECT create_hypertable('unassigned_keyword_daily', 'date', chunk_time_interval => INTERVAL '7 days', if_not_exists => TRUE);
--> statement-breakpoint
SELECT create_hypertable('unassigned_keyword_page_daily', 'date', chunk_time_interval => INTERVAL '7 days', if_not_exists => TRUE);
--> statement-breakpoint
ALTER TABLE unassigned_keyword_daily SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'project_id',
  timescaledb.compress_orderby = 'date DESC, calculated_at DESC'
);
--> statement-breakpoint
ALTER TABLE unassigned_keyword_page_daily SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'project_id',
  timescaledb.compress_orderby = 'date DESC, calculated_at DESC'
);
--> statement-breakpoint
SELECT add_compression_policy('unassigned_keyword_daily', INTERVAL '30 days', if_not_exists => TRUE);
--> statement-breakpoint
SELECT add_compression_policy('unassigned_keyword_page_daily', INTERVAL '30 days', if_not_exists => TRUE);
--> statement-breakpoint
CREATE INDEX "unassigned_keyword_daily_project_date_idx" ON "unassigned_keyword_daily" USING btree ("project_id","date" DESC NULLS LAST);
--> statement-breakpoint
CREATE INDEX "unassigned_keyword_page_daily_project_date_idx" ON "unassigned_keyword_page_daily" USING btree ("project_id","date" DESC NULLS LAST);
--> statement-breakpoint
CREATE INDEX "unassigned_keyword_page_daily_page_date_idx" ON "unassigned_keyword_page_daily" USING btree ("page_id","date" DESC NULLS LAST);
