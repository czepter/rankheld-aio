-- Create cwv_runs hypertable for Core Web Vitals (CWV) Lighthouse runs

CREATE TABLE "cwv_runs" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"cuid" text NOT NULL,
	"page_id" integer NOT NULL,
	"project_id" integer NOT NULL,
	"timestamp" timestamp with time zone DEFAULT now() NOT NULL,
	"run_type" text NOT NULL,
	"metrics" jsonb,
	"performance_score" integer,
	"accessibility_score" integer,
	"best_practices_score" integer,
	"seo_score" integer,
	"pwa_score" integer,
	"report_url" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "cwv_runs_cuid_unique" UNIQUE("cuid")
);
--> statement-breakpoint

-- Add foreign key constraints
ALTER TABLE "cwv_runs" ADD CONSTRAINT "cwv_runs_page_id_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."pages"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "cwv_runs" ADD CONSTRAINT "cwv_runs_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint

-- Create indexes for query performance
CREATE INDEX "cwv_runs_project_timestamp_idx" ON "cwv_runs" USING btree ("project_id","timestamp" DESC);
--> statement-breakpoint
CREATE INDEX "cwv_runs_page_timestamp_idx" ON "cwv_runs" USING btree ("page_id","timestamp" DESC);
--> statement-breakpoint
CREATE INDEX "cwv_runs_run_type_timestamp_idx" ON "cwv_runs" USING btree ("run_type","timestamp" DESC);
--> statement-breakpoint

-- Convert cwv_runs to TimescaleDB hypertable with 1-day chunks for fine-grained CWV time-series
SELECT create_hypertable('cwv_runs', 'timestamp', chunk_time_interval => INTERVAL '1 day', if_not_exists => TRUE);
--> statement-breakpoint

-- Enable compression for cwv_runs (compress after 7 days of data)
ALTER TABLE cwv_runs SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'project_id,page_id',
  timescaledb.compress_orderby = 'timestamp DESC'
);
--> statement-breakpoint
SELECT add_compression_policy('cwv_runs', INTERVAL '7 days', if_not_exists => TRUE);
--> statement-breakpoint

-- Create additional index for performance score queries
CREATE INDEX IF NOT EXISTS cwv_runs_project_perf_score_idx ON cwv_runs (project_id, performance_score DESC, timestamp DESC);
