-- Create remaining 5 GSC hypertables for Phase 2.1

-- gsc_daily_page table (page-level daily aggregations)
CREATE TABLE "gsc_daily_page" (
	"project_gsc_property_id" integer NOT NULL,
	"date" date NOT NULL,
	"page" text NOT NULL,
	"clicks" integer NOT NULL,
	"impressions" integer NOT NULL,
	"ctr" real NOT NULL,
	"position" real NOT NULL,
	"fetched_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint

-- gsc_daily_query_page table (query + page-level daily aggregations)
CREATE TABLE "gsc_daily_query_page" (
	"project_gsc_property_id" integer NOT NULL,
	"date" date NOT NULL,
	"query" text NOT NULL,
	"page" text NOT NULL,
	"clicks" integer NOT NULL,
	"impressions" integer NOT NULL,
	"ctr" real NOT NULL,
	"position" real NOT NULL,
	"fetched_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint

-- gsc_daily_country table (country-level daily aggregations)
CREATE TABLE "gsc_daily_country" (
	"project_gsc_property_id" integer NOT NULL,
	"date" date NOT NULL,
	"country" text NOT NULL,
	"clicks" integer NOT NULL,
	"impressions" integer NOT NULL,
	"ctr" real NOT NULL,
	"position" real NOT NULL,
	"fetched_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint

-- gsc_daily_query_country table (query + country-level daily aggregations)
CREATE TABLE "gsc_daily_query_country" (
	"project_gsc_property_id" integer NOT NULL,
	"date" date NOT NULL,
	"query" text NOT NULL,
	"country" text NOT NULL,
	"clicks" integer NOT NULL,
	"impressions" integer NOT NULL,
	"ctr" real NOT NULL,
	"position" real NOT NULL,
	"fetched_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint

-- gsc_daily_page_country table (page + country-level daily aggregations)
CREATE TABLE "gsc_daily_page_country" (
	"project_gsc_property_id" integer NOT NULL,
	"date" date NOT NULL,
	"page" text NOT NULL,
	"country" text NOT NULL,
	"clicks" integer NOT NULL,
	"impressions" integer NOT NULL,
	"ctr" real NOT NULL,
	"position" real NOT NULL,
	"fetched_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint

-- Add foreign key constraints
ALTER TABLE "gsc_daily_page" ADD CONSTRAINT "gsc_daily_page_project_gsc_property_id_project_gsc_properties_id_fk" FOREIGN KEY ("project_gsc_property_id") REFERENCES "public"."project_gsc_properties"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "gsc_daily_query_page" ADD CONSTRAINT "gsc_daily_query_page_project_gsc_property_id_project_gsc_properties_id_fk" FOREIGN KEY ("project_gsc_property_id") REFERENCES "public"."project_gsc_properties"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "gsc_daily_country" ADD CONSTRAINT "gsc_daily_country_project_gsc_property_id_project_gsc_properties_id_fk" FOREIGN KEY ("project_gsc_property_id") REFERENCES "public"."project_gsc_properties"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "gsc_daily_query_country" ADD CONSTRAINT "gsc_daily_query_country_project_gsc_property_id_project_gsc_properties_id_fk" FOREIGN KEY ("project_gsc_property_id") REFERENCES "public"."project_gsc_properties"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "gsc_daily_page_country" ADD CONSTRAINT "gsc_daily_page_country_project_gsc_property_id_project_gsc_properties_id_fk" FOREIGN KEY ("project_gsc_property_id") REFERENCES "public"."project_gsc_properties"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint

-- Create unique indexes for deduplication
CREATE UNIQUE INDEX "gsc_daily_page_unique" ON "gsc_daily_page" USING btree ("project_gsc_property_id","date","page");
--> statement-breakpoint
CREATE UNIQUE INDEX "gsc_daily_query_page_unique" ON "gsc_daily_query_page" USING btree ("project_gsc_property_id","date","query","page");
--> statement-breakpoint
CREATE UNIQUE INDEX "gsc_daily_country_unique" ON "gsc_daily_country" USING btree ("project_gsc_property_id","date","country");
--> statement-breakpoint
CREATE UNIQUE INDEX "gsc_daily_query_country_unique" ON "gsc_daily_query_country" USING btree ("project_gsc_property_id","date","query","country");
--> statement-breakpoint
CREATE UNIQUE INDEX "gsc_daily_page_country_unique" ON "gsc_daily_page_country" USING btree ("project_gsc_property_id","date","page","country");
--> statement-breakpoint

-- Convert all 5 tables to TimescaleDB hypertables with 7-day chunks
SELECT create_hypertable('gsc_daily_page', 'date', chunk_time_interval => INTERVAL '7 days', if_not_exists => TRUE);
--> statement-breakpoint
SELECT create_hypertable('gsc_daily_query_page', 'date', chunk_time_interval => INTERVAL '7 days', if_not_exists => TRUE);
--> statement-breakpoint
SELECT create_hypertable('gsc_daily_country', 'date', chunk_time_interval => INTERVAL '7 days', if_not_exists => TRUE);
--> statement-breakpoint
SELECT create_hypertable('gsc_daily_query_country', 'date', chunk_time_interval => INTERVAL '7 days', if_not_exists => TRUE);
--> statement-breakpoint
SELECT create_hypertable('gsc_daily_page_country', 'date', chunk_time_interval => INTERVAL '7 days', if_not_exists => TRUE);
--> statement-breakpoint

-- Enable compression for gsc_daily_page
ALTER TABLE gsc_daily_page SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'project_gsc_property_id',
  timescaledb.compress_orderby = 'date DESC'
);
--> statement-breakpoint
SELECT add_compression_policy('gsc_daily_page', INTERVAL '30 days', if_not_exists => TRUE);
--> statement-breakpoint

-- Enable compression for gsc_daily_query_page
ALTER TABLE gsc_daily_query_page SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'project_gsc_property_id',
  timescaledb.compress_orderby = 'date DESC, query, page'
);
--> statement-breakpoint
SELECT add_compression_policy('gsc_daily_query_page', INTERVAL '30 days', if_not_exists => TRUE);
--> statement-breakpoint

-- Enable compression for gsc_daily_country
ALTER TABLE gsc_daily_country SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'project_gsc_property_id',
  timescaledb.compress_orderby = 'date DESC'
);
--> statement-breakpoint
SELECT add_compression_policy('gsc_daily_country', INTERVAL '30 days', if_not_exists => TRUE);
--> statement-breakpoint

-- Enable compression for gsc_daily_query_country
ALTER TABLE gsc_daily_query_country SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'project_gsc_property_id',
  timescaledb.compress_orderby = 'date DESC, query, country'
);
--> statement-breakpoint
SELECT add_compression_policy('gsc_daily_query_country', INTERVAL '30 days', if_not_exists => TRUE);
--> statement-breakpoint

-- Enable compression for gsc_daily_page_country
ALTER TABLE gsc_daily_page_country SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'project_gsc_property_id',
  timescaledb.compress_orderby = 'date DESC, page, country'
);
--> statement-breakpoint
SELECT add_compression_policy('gsc_daily_page_country', INTERVAL '30 days', if_not_exists => TRUE);
--> statement-breakpoint

-- Create query performance indexes

-- gsc_daily_page indexes
CREATE INDEX IF NOT EXISTS gsc_daily_page_proj_date_clicks_idx ON gsc_daily_page (project_gsc_property_id, date DESC, clicks DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS gsc_daily_page_proj_page_idx ON gsc_daily_page (project_gsc_property_id, page, date DESC);
--> statement-breakpoint

-- gsc_daily_query_page indexes
CREATE INDEX IF NOT EXISTS gsc_daily_query_page_proj_date_clicks_idx ON gsc_daily_query_page (project_gsc_property_id, date DESC, clicks DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS gsc_daily_query_page_proj_query_page_idx ON gsc_daily_query_page (project_gsc_property_id, query, page, date DESC);
--> statement-breakpoint

-- gsc_daily_country indexes
CREATE INDEX IF NOT EXISTS gsc_daily_country_proj_date_clicks_idx ON gsc_daily_country (project_gsc_property_id, date DESC, clicks DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS gsc_daily_country_proj_country_idx ON gsc_daily_country (project_gsc_property_id, country, date DESC);
--> statement-breakpoint

-- gsc_daily_query_country indexes
CREATE INDEX IF NOT EXISTS gsc_daily_query_country_proj_date_clicks_idx ON gsc_daily_query_country (project_gsc_property_id, date DESC, clicks DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS gsc_daily_query_country_proj_query_country_idx ON gsc_daily_query_country (project_gsc_property_id, query, country, date DESC);
--> statement-breakpoint

-- gsc_daily_page_country indexes
CREATE INDEX IF NOT EXISTS gsc_daily_page_country_proj_date_clicks_idx ON gsc_daily_page_country (project_gsc_property_id, date DESC, clicks DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS gsc_daily_page_country_proj_page_country_idx ON gsc_daily_page_country (project_gsc_property_id, page, country, date DESC);
