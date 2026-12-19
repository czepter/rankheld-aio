-- Bing Webmaster Tools. Per-user OAuth connections, one Bing site per project,
-- a run log per dataset, six historized hypertables and the URL submission log.
-- Non-destructive and re-runnable. Nothing is added to pages, backlink_snapshots
-- or domain_metrics.
CREATE TABLE IF NOT EXISTS "bing_connections" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"cuid" text NOT NULL,
	"user_id" text NOT NULL,
	"account_email" text NOT NULL,
	"access_token_encrypted" text NOT NULL,
	"refresh_token_encrypted" text NOT NULL,
	"scopes" text[] NOT NULL,
	"expires_at" timestamp NOT NULL,
	"reauth_required_at" timestamp with time zone,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "bing_connections_cuid_unique" UNIQUE("cuid")
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "bing_connections" ADD CONSTRAINT "bing_connections_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bing_connections_user_idx" ON "bing_connections" USING btree ("user_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "project_bing_sites" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"cuid" text NOT NULL,
	"project_id" integer NOT NULL,
	"bing_connection_id" bigint,
	"site_url" text NOT NULL,
	"last_sync_at" timestamp with time zone,
	"last_sync_status" text,
	"last_sync_error" text,
	"can_submit" boolean,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "project_bing_sites_cuid_unique" UNIQUE("cuid")
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "project_bing_sites" ADD CONSTRAINT "project_bing_sites_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "project_bing_sites" ADD CONSTRAINT "project_bing_sites_bing_connection_id_bing_connections_id_fk" FOREIGN KEY ("bing_connection_id") REFERENCES "public"."bing_connections"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "project_bing_sites_project_unique" ON "project_bing_sites" USING btree ("project_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "project_bing_sites_connection_idx" ON "project_bing_sites" USING btree ("bing_connection_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "bing_sync_runs" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"cuid" text NOT NULL,
	"project_bing_site_id" bigint NOT NULL,
	"dataset" text NOT NULL,
	"trigger" text NOT NULL,
	"status" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	"rows_written" integer DEFAULT 0 NOT NULL,
	"rows_skipped" integer DEFAULT 0 NOT NULL,
	"error_code" text,
	"bull_job_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bing_sync_runs_cuid_unique" UNIQUE("cuid"),
	CONSTRAINT "bing_sync_runs_dataset_check" CHECK ("dataset" in ('traffic','queries','pages','crawl','issues','links'))
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "bing_sync_runs" ADD CONSTRAINT "bing_sync_runs_project_bing_site_id_project_bing_sites_id_fk" FOREIGN KEY ("project_bing_site_id") REFERENCES "public"."project_bing_sites"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bing_sync_runs_site_started_idx" ON "bing_sync_runs" USING btree ("project_bing_site_id","started_at" DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "bing_traffic_daily" (
	"project_bing_site_id" bigint NOT NULL,
	"date" date NOT NULL,
	"clicks" integer DEFAULT 0 NOT NULL,
	"impressions" integer DEFAULT 0 NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "bing_query_weekly" (
	"project_bing_site_id" bigint NOT NULL,
	"period_date" date NOT NULL,
	"query" text NOT NULL,
	"clicks" integer DEFAULT 0 NOT NULL,
	"impressions" integer DEFAULT 0 NOT NULL,
	"avg_click_position" real,
	"avg_impression_position" real,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "bing_page_weekly" (
	"project_bing_site_id" bigint NOT NULL,
	"period_date" date NOT NULL,
	"page_url" text NOT NULL,
	"page_id" bigint,
	"clicks" integer DEFAULT 0 NOT NULL,
	"impressions" integer DEFAULT 0 NOT NULL,
	"avg_click_position" real,
	"avg_impression_position" real,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "bing_crawl_daily" (
	"project_bing_site_id" bigint NOT NULL,
	"date" date NOT NULL,
	"crawled_pages" integer,
	"crawl_errors" integer,
	"in_index" integer,
	"in_links" integer,
	"code_2xx" integer,
	"code_301" integer,
	"code_302" integer,
	"code_4xx" integer,
	"code_5xx" integer,
	"all_other_codes" integer,
	"blocked_by_robots_txt" integer,
	"contains_malware" integer,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "bing_crawl_issue_daily" (
	"project_bing_site_id" bigint NOT NULL,
	"captured_on" date NOT NULL,
	"url" text NOT NULL,
	"http_code" integer,
	"issues_flags" integer DEFAULT 0 NOT NULL,
	"in_links" integer,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "bing_link_counts_daily" (
	"project_bing_site_id" bigint NOT NULL,
	"captured_on" date NOT NULL,
	"page_url" text NOT NULL,
	"link_count" integer DEFAULT 0 NOT NULL,
	"page_id" bigint,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "bing_traffic_daily" ADD CONSTRAINT "bing_traffic_daily_project_bing_site_id_fk" FOREIGN KEY ("project_bing_site_id") REFERENCES "public"."project_bing_sites"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "bing_query_weekly" ADD CONSTRAINT "bing_query_weekly_project_bing_site_id_fk" FOREIGN KEY ("project_bing_site_id") REFERENCES "public"."project_bing_sites"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "bing_page_weekly" ADD CONSTRAINT "bing_page_weekly_project_bing_site_id_fk" FOREIGN KEY ("project_bing_site_id") REFERENCES "public"."project_bing_sites"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "bing_page_weekly" ADD CONSTRAINT "bing_page_weekly_page_id_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."pages"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "bing_crawl_daily" ADD CONSTRAINT "bing_crawl_daily_project_bing_site_id_fk" FOREIGN KEY ("project_bing_site_id") REFERENCES "public"."project_bing_sites"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "bing_crawl_issue_daily" ADD CONSTRAINT "bing_crawl_issue_daily_project_bing_site_id_fk" FOREIGN KEY ("project_bing_site_id") REFERENCES "public"."project_bing_sites"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "bing_link_counts_daily" ADD CONSTRAINT "bing_link_counts_daily_project_bing_site_id_fk" FOREIGN KEY ("project_bing_site_id") REFERENCES "public"."project_bing_sites"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "bing_link_counts_daily" ADD CONSTRAINT "bing_link_counts_daily_page_id_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."pages"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
SELECT create_hypertable('bing_traffic_daily', 'date', chunk_time_interval => INTERVAL '30 days', if_not_exists => TRUE);--> statement-breakpoint
SELECT create_hypertable('bing_query_weekly', 'period_date', chunk_time_interval => INTERVAL '30 days', if_not_exists => TRUE);--> statement-breakpoint
SELECT create_hypertable('bing_page_weekly', 'period_date', chunk_time_interval => INTERVAL '30 days', if_not_exists => TRUE);--> statement-breakpoint
SELECT create_hypertable('bing_crawl_daily', 'date', chunk_time_interval => INTERVAL '30 days', if_not_exists => TRUE);--> statement-breakpoint
SELECT create_hypertable('bing_crawl_issue_daily', 'captured_on', chunk_time_interval => INTERVAL '30 days', if_not_exists => TRUE);--> statement-breakpoint
SELECT create_hypertable('bing_link_counts_daily', 'captured_on', chunk_time_interval => INTERVAL '30 days', if_not_exists => TRUE);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "bing_traffic_daily_unique" ON "bing_traffic_daily" USING btree ("project_bing_site_id","date");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "bing_query_weekly_unique" ON "bing_query_weekly" USING btree ("project_bing_site_id","period_date","query");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bing_query_weekly_query_idx" ON "bing_query_weekly" USING btree ("project_bing_site_id","query","period_date");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "bing_page_weekly_unique" ON "bing_page_weekly" USING btree ("project_bing_site_id","period_date","page_url");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bing_page_weekly_page_idx" ON "bing_page_weekly" USING btree ("project_bing_site_id","page_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "bing_crawl_daily_unique" ON "bing_crawl_daily" USING btree ("project_bing_site_id","date");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "bing_crawl_issue_daily_unique" ON "bing_crawl_issue_daily" USING btree ("project_bing_site_id","captured_on","url");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "bing_link_counts_daily_unique" ON "bing_link_counts_daily" USING btree ("project_bing_site_id","captured_on","page_url");--> statement-breakpoint
ALTER TABLE bing_traffic_daily SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'project_bing_site_id',
  timescaledb.compress_orderby = 'date DESC'
);
--> statement-breakpoint
ALTER TABLE bing_query_weekly SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'project_bing_site_id',
  timescaledb.compress_orderby = 'period_date DESC, query'
);
--> statement-breakpoint
ALTER TABLE bing_page_weekly SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'project_bing_site_id',
  timescaledb.compress_orderby = 'period_date DESC, page_url'
);
--> statement-breakpoint
ALTER TABLE bing_crawl_daily SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'project_bing_site_id',
  timescaledb.compress_orderby = 'date DESC'
);
--> statement-breakpoint
ALTER TABLE bing_crawl_issue_daily SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'project_bing_site_id',
  timescaledb.compress_orderby = 'captured_on DESC, url'
);
--> statement-breakpoint
ALTER TABLE bing_link_counts_daily SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'project_bing_site_id',
  timescaledb.compress_orderby = 'captured_on DESC, page_url'
);
--> statement-breakpoint
SELECT add_compression_policy('bing_traffic_daily', INTERVAL '30 days', if_not_exists => TRUE);--> statement-breakpoint
SELECT add_compression_policy('bing_query_weekly', INTERVAL '30 days', if_not_exists => TRUE);--> statement-breakpoint
SELECT add_compression_policy('bing_page_weekly', INTERVAL '30 days', if_not_exists => TRUE);--> statement-breakpoint
SELECT add_compression_policy('bing_crawl_daily', INTERVAL '30 days', if_not_exists => TRUE);--> statement-breakpoint
SELECT add_compression_policy('bing_crawl_issue_daily', INTERVAL '30 days', if_not_exists => TRUE);--> statement-breakpoint
SELECT add_compression_policy('bing_link_counts_daily', INTERVAL '30 days', if_not_exists => TRUE);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "bing_url_submissions" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"cuid" text NOT NULL,
	"project_id" integer NOT NULL,
	"project_bing_site_id" bigint,
	"source" text NOT NULL,
	"url_count" integer NOT NULL,
	"skipped_count" integer DEFAULT 0 NOT NULL,
	"skipped" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"quota_before" integer,
	"quota_after" integer,
	"result" text NOT NULL,
	"error_code" text,
	"requested_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bing_url_submissions_cuid_unique" UNIQUE("cuid"),
	CONSTRAINT "bing_url_submissions_source_check" CHECK ("source" in ('ui','mcp')),
	CONSTRAINT "bing_url_submissions_result_check" CHECK ("result" in ('sent','quota_exceeded','rejected','error'))
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "bing_url_submissions" ADD CONSTRAINT "bing_url_submissions_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "bing_url_submissions" ADD CONSTRAINT "bing_url_submissions_project_bing_site_id_fk" FOREIGN KEY ("project_bing_site_id") REFERENCES "public"."project_bing_sites"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bing_url_submissions_project_created_idx" ON "bing_url_submissions" USING btree ("project_id","created_at" DESC);
