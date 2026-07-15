CREATE TABLE IF NOT EXISTS "serp_keywords" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"cuid" text NOT NULL,
	"keyword" text NOT NULL,
	"normalized_keyword" text NOT NULL,
	"location_code" integer NOT NULL,
	"language_code" text NOT NULL,
	"device" text DEFAULT 'desktop' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"last_enqueued_at" timestamp with time zone,
	"last_measured_at" timestamp with time zone,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "serp_keywords_cuid_unique" UNIQUE("cuid")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tracked_keywords" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"cuid" text NOT NULL,
	"project_id" integer NOT NULL,
	"serp_keyword_id" integer NOT NULL,
	"keyword" text NOT NULL,
	"normalized_keyword" text NOT NULL,
	"source" text DEFAULT 'manual' NOT NULL,
	"target_page_id" integer,
	"target_page_url" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "tracked_keywords_cuid_unique" UNIQUE("cuid")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "serp_rankings" (
	"serp_keyword_id" integer NOT NULL,
	"date" date NOT NULL,
	"top_domain" text,
	"top_domain_rank" integer,
	"items" jsonb NOT NULL,
	"features" text[] DEFAULT '{}' NOT NULL,
	"result_count" integer DEFAULT 0 NOT NULL,
	"provider_task_id" text,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "keyword_search_volume" (
	"normalized_keyword" text NOT NULL,
	"location_code" integer NOT NULL,
	"language_code" text NOT NULL,
	"search_volume" integer,
	"cpc" real,
	"competition_index" integer,
	"monthly_searches" jsonb,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "tracked_keywords" ADD CONSTRAINT "tracked_keywords_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "tracked_keywords" ADD CONSTRAINT "tracked_keywords_serp_keyword_id_serp_keywords_id_fk" FOREIGN KEY ("serp_keyword_id") REFERENCES "public"."serp_keywords"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "tracked_keywords" ADD CONSTRAINT "tracked_keywords_target_page_id_pages_id_fk" FOREIGN KEY ("target_page_id") REFERENCES "public"."pages"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "serp_rankings" ADD CONSTRAINT "serp_rankings_serp_keyword_id_serp_keywords_id_fk" FOREIGN KEY ("serp_keyword_id") REFERENCES "public"."serp_keywords"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
SELECT create_hypertable('serp_rankings', 'date', chunk_time_interval => INTERVAL '30 days', if_not_exists => TRUE);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "serp_keywords_unit_unique" ON "serp_keywords" USING btree ("normalized_keyword","location_code","language_code","device");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "serp_keywords_active_idx" ON "serp_keywords" USING btree ("active","last_enqueued_at");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "tracked_keywords_project_serp_unique" ON "tracked_keywords" USING btree ("project_id","serp_keyword_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tracked_keywords_project_idx" ON "tracked_keywords" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tracked_keywords_serp_keyword_idx" ON "tracked_keywords" USING btree ("serp_keyword_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "serp_rankings_unique" ON "serp_rankings" USING btree ("serp_keyword_id","date");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "serp_rankings_keyword_date_idx" ON "serp_rankings" USING btree ("serp_keyword_id","date" DESC);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "keyword_search_volume_unique" ON "keyword_search_volume" USING btree ("normalized_keyword","location_code","language_code");
