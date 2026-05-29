CREATE TABLE "gsc_connections" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"cuid" text NOT NULL,
	"user_id" text NOT NULL,
	"google_account_email" text NOT NULL,
	"access_token_encrypted" text NOT NULL,
	"refresh_token_encrypted" text NOT NULL,
	"scopes" text[] NOT NULL,
	"expires_at" timestamp NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "gsc_connections_cuid_unique" UNIQUE("cuid")
);
--> statement-breakpoint
CREATE TABLE "gsc_daily" (
	"project_gsc_property_id" integer NOT NULL,
	"date" date NOT NULL,
	"clicks" integer NOT NULL,
	"impressions" integer NOT NULL,
	"ctr" real NOT NULL,
	"position" real NOT NULL,
	"fetched_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "gsc_daily_query" (
	"project_gsc_property_id" integer NOT NULL,
	"date" date NOT NULL,
	"query" text NOT NULL,
	"clicks" integer NOT NULL,
	"impressions" integer NOT NULL,
	"ctr" real NOT NULL,
	"position" real NOT NULL,
	"fetched_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "project_gsc_properties" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"cuid" text NOT NULL,
	"project_id" integer NOT NULL,
	"gsc_connection_id" integer,
	"property_url" text NOT NULL,
	"property_type" text NOT NULL,
	"backfill_months" integer DEFAULT 3 NOT NULL,
	"last_sync_at" timestamp,
	"last_sync_status" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "project_gsc_properties_cuid_unique" UNIQUE("cuid")
);
--> statement-breakpoint
CREATE TABLE "projects" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"cuid" text NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"root_url" text NOT NULL,
	"cwv_device_profile" text DEFAULT 'mobile' NOT NULL,
	"cwv_enabled" boolean DEFAULT true NOT NULL,
	"rendering_mode" text DEFAULT 'auto' NOT NULL,
	"rendering_detected_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "projects_cuid_unique" UNIQUE("cuid")
);
--> statement-breakpoint
CREATE TABLE "sync_jobs" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"cuid" text NOT NULL,
	"project_id" integer,
	"project_gsc_property_id" integer,
	"kind" text NOT NULL,
	"status" text NOT NULL,
	"started_at" timestamp,
	"completed_at" timestamp,
	"error_message" text,
	"payload" jsonb,
	"bull_job_id" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "sync_jobs_cuid_unique" UNIQUE("cuid")
);
--> statement-breakpoint
ALTER TABLE "gsc_connections" ADD CONSTRAINT "gsc_connections_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gsc_daily" ADD CONSTRAINT "gsc_daily_project_gsc_property_id_project_gsc_properties_id_fk" FOREIGN KEY ("project_gsc_property_id") REFERENCES "public"."project_gsc_properties"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gsc_daily_query" ADD CONSTRAINT "gsc_daily_query_project_gsc_property_id_project_gsc_properties_id_fk" FOREIGN KEY ("project_gsc_property_id") REFERENCES "public"."project_gsc_properties"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_gsc_properties" ADD CONSTRAINT "project_gsc_properties_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_gsc_properties" ADD CONSTRAINT "project_gsc_properties_gsc_connection_id_gsc_connections_id_fk" FOREIGN KEY ("gsc_connection_id") REFERENCES "public"."gsc_connections"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sync_jobs" ADD CONSTRAINT "sync_jobs_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sync_jobs" ADD CONSTRAINT "sync_jobs_project_gsc_property_id_project_gsc_properties_id_fk" FOREIGN KEY ("project_gsc_property_id") REFERENCES "public"."project_gsc_properties"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "gsc_daily_unique" ON "gsc_daily" USING btree ("project_gsc_property_id","date");--> statement-breakpoint
CREATE UNIQUE INDEX "gsc_daily_query_unique" ON "gsc_daily_query" USING btree ("project_gsc_property_id","date","query");--> statement-breakpoint
CREATE UNIQUE INDEX "project_gsc_properties_unique" ON "project_gsc_properties" USING btree ("project_id","property_url");
--> statement-breakpoint

-- T1 raw hypertables: gsc_daily and gsc_daily_query
SELECT create_hypertable('gsc_daily', 'date', chunk_time_interval => INTERVAL '7 days', if_not_exists => TRUE);
--> statement-breakpoint
ALTER TABLE gsc_daily SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'project_gsc_property_id',
  timescaledb.compress_orderby = 'date DESC'
);
--> statement-breakpoint
SELECT add_compression_policy('gsc_daily', INTERVAL '30 days', if_not_exists => TRUE);
--> statement-breakpoint
SELECT create_hypertable('gsc_daily_query', 'date', chunk_time_interval => INTERVAL '7 days', if_not_exists => TRUE);
--> statement-breakpoint
ALTER TABLE gsc_daily_query SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'project_gsc_property_id',
  timescaledb.compress_orderby = 'date DESC, query'
);
--> statement-breakpoint
SELECT add_compression_policy('gsc_daily_query', INTERVAL '30 days', if_not_exists => TRUE);