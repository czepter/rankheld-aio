CREATE TABLE "cwv_runs" (
	"cuid" text NOT NULL,
	"page_id" integer NOT NULL,
	"project_id" integer NOT NULL,
	"captured_at" timestamp with time zone DEFAULT now() NOT NULL,
	"device" text DEFAULT 'mobile' NOT NULL,
	"lcp" real,
	"fid" real,
	"inp" real,
	"cls" real,
	"fcp" real,
	"performance_score" integer,
	"accessibility_score" integer,
	"best_practices_score" integer,
	"seo_score" integer,
	"lighthouse_version" text,
	"run_duration_ms" integer,
	"error_message" text,
	"raw_json_url" text
);
--> statement-breakpoint
ALTER TABLE "cwv_runs" ADD CONSTRAINT "cwv_runs_page_id_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."pages"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "cwv_runs" ADD CONSTRAINT "cwv_runs_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
SELECT create_hypertable('cwv_runs', 'captured_at', chunk_time_interval => INTERVAL '7 days', if_not_exists => TRUE);
--> statement-breakpoint
ALTER TABLE cwv_runs SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'project_id',
  timescaledb.compress_orderby = 'captured_at DESC'
);
--> statement-breakpoint
SELECT add_compression_policy('cwv_runs', INTERVAL '90 days', if_not_exists => TRUE);
--> statement-breakpoint
CREATE INDEX "cwv_runs_project_page_captured_idx" ON "cwv_runs" USING btree ("project_id","page_id","captured_at" DESC);
