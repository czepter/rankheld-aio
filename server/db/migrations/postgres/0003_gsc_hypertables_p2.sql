-- Create remaining 5 GSC hypertables for Phase 2.1

-- gsc_daily_page table (page-level daily aggregations)
CREATE TABLE "gsc_daily_page" (
	"project_gsc_property_id" integer NOT NULL,
	"date" date NOT NULL,
	"page_url" text NOT NULL,
	"page_id" integer,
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
	"page_url" text NOT NULL,
	"page_id" integer,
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
	"page_url" text NOT NULL,
	"page_id" integer,
	"country" text NOT NULL,
	"clicks" integer NOT NULL,
	"impressions" integer NOT NULL,
	"ctr" real NOT NULL,
	"position" real NOT NULL,
	"fetched_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint

-- Foreign key constraints for project_gsc_property_id
ALTER TABLE "gsc_daily_page" ADD CONSTRAINT "gsc_daily_page_project_gsc_property_id_project_gsc_properties_i" FOREIGN KEY ("project_gsc_property_id") REFERENCES "public"."project_gsc_properties"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "gsc_daily_query_page" ADD CONSTRAINT "gsc_daily_query_page_project_gsc_property_id_project_gsc_proper" FOREIGN KEY ("project_gsc_property_id") REFERENCES "public"."project_gsc_properties"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "gsc_daily_country" ADD CONSTRAINT "gsc_daily_country_project_gsc_property_id_project_gsc_propertie" FOREIGN KEY ("project_gsc_property_id") REFERENCES "public"."project_gsc_properties"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "gsc_daily_query_country" ADD CONSTRAINT "gsc_daily_query_country_project_gsc_property_id_project_gsc_pro" FOREIGN KEY ("project_gsc_property_id") REFERENCES "public"."project_gsc_properties"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "gsc_daily_page_country" ADD CONSTRAINT "gsc_daily_page_country_project_gsc_property_id_project_gsc_prop" FOREIGN KEY ("project_gsc_property_id") REFERENCES "public"."project_gsc_properties"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint


-- Unique deduplication indexes
CREATE UNIQUE INDEX "gsc_daily_page_unique" ON "gsc_daily_page" USING btree ("project_gsc_property_id","date","page_url");
--> statement-breakpoint
CREATE UNIQUE INDEX "gsc_daily_query_page_unique" ON "gsc_daily_query_page" USING btree ("project_gsc_property_id","date","query","page_url");
--> statement-breakpoint
CREATE UNIQUE INDEX "gsc_daily_country_unique" ON "gsc_daily_country" USING btree ("project_gsc_property_id","date","country");
--> statement-breakpoint
CREATE UNIQUE INDEX "gsc_daily_query_country_unique" ON "gsc_daily_query_country" USING btree ("project_gsc_property_id","date","query","country");
--> statement-breakpoint
CREATE UNIQUE INDEX "gsc_daily_page_country_unique" ON "gsc_daily_page_country" USING btree ("project_gsc_property_id","date","page_url","country");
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

-- Compression policies
ALTER TABLE gsc_daily_page SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'project_gsc_property_id',
  timescaledb.compress_orderby = 'date DESC'
);
--> statement-breakpoint
SELECT add_compression_policy('gsc_daily_page', INTERVAL '30 days', if_not_exists => TRUE);
--> statement-breakpoint

ALTER TABLE gsc_daily_query_page SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'project_gsc_property_id',
  timescaledb.compress_orderby = 'date DESC, query, page_url'
);
--> statement-breakpoint
SELECT add_compression_policy('gsc_daily_query_page', INTERVAL '30 days', if_not_exists => TRUE);
--> statement-breakpoint

ALTER TABLE gsc_daily_country SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'project_gsc_property_id',
  timescaledb.compress_orderby = 'date DESC'
);
--> statement-breakpoint
SELECT add_compression_policy('gsc_daily_country', INTERVAL '30 days', if_not_exists => TRUE);
--> statement-breakpoint

ALTER TABLE gsc_daily_query_country SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'project_gsc_property_id',
  timescaledb.compress_orderby = 'date DESC, query, country'
);
--> statement-breakpoint
SELECT add_compression_policy('gsc_daily_query_country', INTERVAL '30 days', if_not_exists => TRUE);
--> statement-breakpoint

ALTER TABLE gsc_daily_page_country SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'project_gsc_property_id',
  timescaledb.compress_orderby = 'date DESC, page_url, country'
);
--> statement-breakpoint
SELECT add_compression_policy('gsc_daily_page_country', INTERVAL '30 days', if_not_exists => TRUE);
--> statement-breakpoint

-- Query performance indexes
CREATE INDEX IF NOT EXISTS gsc_daily_page_proj_date_clicks_idx ON gsc_daily_page (project_gsc_property_id, date DESC, clicks DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS gsc_daily_page_proj_page_idx ON gsc_daily_page (project_gsc_property_id, page_url, date DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS gsc_daily_query_page_proj_date_clicks_idx ON gsc_daily_query_page (project_gsc_property_id, date DESC, clicks DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS gsc_daily_query_page_proj_query_page_idx ON gsc_daily_query_page (project_gsc_property_id, query, page_url, date DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS gsc_daily_country_proj_date_clicks_idx ON gsc_daily_country (project_gsc_property_id, date DESC, clicks DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS gsc_daily_country_proj_country_idx ON gsc_daily_country (project_gsc_property_id, country, date DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS gsc_daily_query_country_proj_date_clicks_idx ON gsc_daily_query_country (project_gsc_property_id, date DESC, clicks DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS gsc_daily_query_country_proj_query_country_idx ON gsc_daily_query_country (project_gsc_property_id, query, country, date DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS gsc_daily_page_country_proj_date_clicks_idx ON gsc_daily_page_country (project_gsc_property_id, date DESC, clicks DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS gsc_daily_page_country_proj_page_country_idx ON gsc_daily_page_country (project_gsc_property_id, page_url, country, date DESC);
