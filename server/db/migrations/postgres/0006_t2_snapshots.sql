-- Phase 4.1-4.3: Create T2 bitemporal snapshot hypertables for dashboard rollups

-- project_snapshots: daily rollup of GSC + CWV metrics per project
CREATE TABLE "project_snapshots" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"cuid" text NOT NULL,
	"project_id" integer NOT NULL,
	"date" date NOT NULL,
	"metrics" jsonb NOT NULL,
	"vs_30d_ago" jsonb,
	"snapshot_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "project_snapshots_cuid_unique" UNIQUE("cuid")
);
--> statement-breakpoint

-- query_snapshots: top queries with 30-day trends and volatility scores
CREATE TABLE "query_snapshots" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"cuid" text NOT NULL,
	"project_id" integer NOT NULL,
	"date" date NOT NULL,
	"query" text NOT NULL,
	"clicks" integer NOT NULL,
	"impressions" integer NOT NULL,
	"ctr" real NOT NULL,
	"position" real NOT NULL,
	"trend_30d" text DEFAULT 'stable' NOT NULL,
	"volatility_score" real,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "query_snapshots_cuid_unique" UNIQUE("cuid")
);
--> statement-breakpoint

-- page_snapshots: page-level trends and stability metrics
CREATE TABLE "page_snapshots" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"cuid" text NOT NULL,
	"project_id" integer NOT NULL,
	"page_id" integer,
	"date" date NOT NULL,
	"clicks" integer NOT NULL,
	"impressions" integer NOT NULL,
	"ctr" real NOT NULL,
	"position" real NOT NULL,
	"status_code" integer,
	"rendering_mode" text,
	"avg_cwv_score" integer,
	"trend_30d" text DEFAULT 'stable' NOT NULL,
	"volatility_score" real,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "page_snapshots_cuid_unique" UNIQUE("cuid")
);
--> statement-breakpoint

-- query_volatilities: query ranking volatility and stability metrics
CREATE TABLE "query_volatilities" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"cuid" text NOT NULL,
	"project_id" integer NOT NULL,
	"date" date NOT NULL,
	"query" text NOT NULL,
	"position_changes_30d" integer,
	"click_variance" real,
	"impression_variance" real,
	"stability_score" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "query_volatilities_cuid_unique" UNIQUE("cuid")
);
--> statement-breakpoint

-- Add foreign key constraints
ALTER TABLE "project_snapshots" ADD CONSTRAINT "project_snapshots_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "query_snapshots" ADD CONSTRAINT "query_snapshots_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "page_snapshots" ADD CONSTRAINT "page_snapshots_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "page_snapshots" ADD CONSTRAINT "page_snapshots_page_id_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."pages"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "query_volatilities" ADD CONSTRAINT "query_volatilities_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint

-- Create indexes for query performance on all snapshot tables
CREATE INDEX "project_snapshots_project_date_idx" ON "project_snapshots" USING btree ("project_id","date" DESC);
--> statement-breakpoint
CREATE INDEX "query_snapshots_project_date_idx" ON "query_snapshots" USING btree ("project_id","date" DESC);
--> statement-breakpoint
CREATE INDEX "query_snapshots_query_date_idx" ON "query_snapshots" USING btree ("query","date" DESC);
--> statement-breakpoint
CREATE INDEX "page_snapshots_project_date_idx" ON "page_snapshots" USING btree ("project_id","date" DESC);
--> statement-breakpoint
CREATE INDEX "page_snapshots_page_date_idx" ON "page_snapshots" USING btree ("page_id","date" DESC);
--> statement-breakpoint
CREATE INDEX "query_volatilities_project_date_idx" ON "query_volatilities" USING btree ("project_id","date" DESC);
--> statement-breakpoint
CREATE INDEX "query_volatilities_query_date_idx" ON "query_volatilities" USING btree ("query","date" DESC);
--> statement-breakpoint

-- Convert snapshot tables to TimescaleDB hypertables with 1-day chunks for optimal daily aggregation
SELECT create_hypertable('project_snapshots', 'date', chunk_time_interval => INTERVAL '1 day', if_not_exists => TRUE);
--> statement-breakpoint
SELECT create_hypertable('query_snapshots', 'date', chunk_time_interval => INTERVAL '1 day', if_not_exists => TRUE);
--> statement-breakpoint
SELECT create_hypertable('page_snapshots', 'date', chunk_time_interval => INTERVAL '1 day', if_not_exists => TRUE);
--> statement-breakpoint
SELECT create_hypertable('query_volatilities', 'date', chunk_time_interval => INTERVAL '1 day', if_not_exists => TRUE);
--> statement-breakpoint

-- Enable compression for all snapshot tables (compress after 30 days of data)
ALTER TABLE project_snapshots SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'project_id',
  timescaledb.compress_orderby = 'date DESC'
);
--> statement-breakpoint
SELECT add_compression_policy('project_snapshots', INTERVAL '30 days', if_not_exists => TRUE);
--> statement-breakpoint

ALTER TABLE query_snapshots SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'project_id',
  timescaledb.compress_orderby = 'date DESC'
);
--> statement-breakpoint
SELECT add_compression_policy('query_snapshots', INTERVAL '30 days', if_not_exists => TRUE);
--> statement-breakpoint

ALTER TABLE page_snapshots SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'project_id',
  timescaledb.compress_orderby = 'date DESC'
);
--> statement-breakpoint
SELECT add_compression_policy('page_snapshots', INTERVAL '30 days', if_not_exists => TRUE);
--> statement-breakpoint

ALTER TABLE query_volatilities SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'project_id',
  timescaledb.compress_orderby = 'date DESC'
);
--> statement-breakpoint
SELECT add_compression_policy('query_volatilities', INTERVAL '30 days', if_not_exists => TRUE);
--> statement-breakpoint

-- Create additional indexes for specific query patterns
CREATE INDEX IF NOT EXISTS project_snapshots_perf_idx ON project_snapshots (project_id, date DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS query_snapshots_trend_idx ON query_snapshots (project_id, trend_30d, date DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS page_snapshots_trend_idx ON page_snapshots (project_id, trend_30d, date DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS query_volatilities_stability_idx ON query_volatilities (project_id, stability_score DESC, date DESC);
