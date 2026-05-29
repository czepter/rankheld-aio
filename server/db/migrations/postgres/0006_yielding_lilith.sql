CREATE TABLE "page_snapshots" (
	"project_id" integer NOT NULL,
	"page_id" integer,
	"valid_for_date" date NOT NULL,
	"calculated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"clicks" integer NOT NULL,
	"impressions" integer NOT NULL,
	"ctr" real NOT NULL,
	"position" real NOT NULL,
	"status_code" integer,
	"rendering_mode" text,
	"avg_cwv_score" integer
);
--> statement-breakpoint
CREATE TABLE "project_snapshots" (
	"project_id" integer NOT NULL,
	"valid_for_date" date NOT NULL,
	"calculated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"metrics" jsonb NOT NULL,
	"vs_30d_ago" jsonb
);
--> statement-breakpoint
CREATE TABLE "query_snapshots" (
	"project_id" integer NOT NULL,
	"query" text NOT NULL,
	"valid_for_date" date NOT NULL,
	"calculated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"clicks" integer NOT NULL,
	"impressions" integer NOT NULL,
	"ctr" real NOT NULL,
	"position" real NOT NULL
);
--> statement-breakpoint
CREATE TABLE "query_volatilities" (
	"project_id" integer NOT NULL,
	"query" text NOT NULL,
	"window_days" integer DEFAULT 30 NOT NULL,
	"valid_for_date" date NOT NULL,
	"calculated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"position_delta" real,
	"clicks_delta" real,
	"impressions_delta" real,
	"volatility_score" real
);
--> statement-breakpoint
ALTER TABLE "page_snapshots" ADD CONSTRAINT "page_snapshots_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "page_snapshots" ADD CONSTRAINT "page_snapshots_page_id_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."pages"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "project_snapshots" ADD CONSTRAINT "project_snapshots_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "query_snapshots" ADD CONSTRAINT "query_snapshots_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "query_volatilities" ADD CONSTRAINT "query_volatilities_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
SELECT create_hypertable('page_snapshots', 'valid_for_date', chunk_time_interval => INTERVAL '30 days', if_not_exists => TRUE);
--> statement-breakpoint
SELECT create_hypertable('project_snapshots', 'valid_for_date', chunk_time_interval => INTERVAL '30 days', if_not_exists => TRUE);
--> statement-breakpoint
SELECT create_hypertable('query_snapshots', 'valid_for_date', chunk_time_interval => INTERVAL '30 days', if_not_exists => TRUE);
--> statement-breakpoint
SELECT create_hypertable('query_volatilities', 'valid_for_date', chunk_time_interval => INTERVAL '30 days', if_not_exists => TRUE);
--> statement-breakpoint
ALTER TABLE page_snapshots SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'project_id',
  timescaledb.compress_orderby = 'valid_for_date DESC, calculated_at DESC'
);
--> statement-breakpoint
SELECT add_compression_policy('page_snapshots', INTERVAL '90 days', if_not_exists => TRUE);
--> statement-breakpoint
ALTER TABLE project_snapshots SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'project_id',
  timescaledb.compress_orderby = 'valid_for_date DESC, calculated_at DESC'
);
--> statement-breakpoint
SELECT add_compression_policy('project_snapshots', INTERVAL '90 days', if_not_exists => TRUE);
--> statement-breakpoint
ALTER TABLE query_snapshots SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'project_id',
  timescaledb.compress_orderby = 'valid_for_date DESC, calculated_at DESC'
);
--> statement-breakpoint
SELECT add_compression_policy('query_snapshots', INTERVAL '90 days', if_not_exists => TRUE);
--> statement-breakpoint
ALTER TABLE query_volatilities SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'project_id',
  timescaledb.compress_orderby = 'valid_for_date DESC, calculated_at DESC'
);
--> statement-breakpoint
SELECT add_compression_policy('query_volatilities', INTERVAL '90 days', if_not_exists => TRUE);
--> statement-breakpoint
CREATE INDEX "page_snapshots_project_date_idx" ON "page_snapshots" USING btree ("project_id","valid_for_date" DESC NULLS LAST);
--> statement-breakpoint
CREATE INDEX "page_snapshots_page_date_idx" ON "page_snapshots" USING btree ("page_id","valid_for_date" DESC NULLS LAST);
--> statement-breakpoint
CREATE INDEX "project_snapshots_project_date_calc_idx" ON "project_snapshots" USING btree ("project_id","valid_for_date" DESC NULLS LAST,"calculated_at" DESC NULLS LAST);
--> statement-breakpoint
CREATE INDEX "query_snapshots_project_date_idx" ON "query_snapshots" USING btree ("project_id","valid_for_date" DESC NULLS LAST);
--> statement-breakpoint
CREATE INDEX "query_snapshots_query_date_idx" ON "query_snapshots" USING btree ("query","valid_for_date" DESC NULLS LAST);
--> statement-breakpoint
CREATE INDEX "query_volatilities_project_date_idx" ON "query_volatilities" USING btree ("project_id","valid_for_date" DESC NULLS LAST);
--> statement-breakpoint
CREATE INDEX "query_volatilities_query_date_idx" ON "query_volatilities" USING btree ("query","valid_for_date" DESC NULLS LAST);
