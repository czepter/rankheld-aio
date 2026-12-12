-- More analytics sources than Google (RANKH-65b). The Google tables are renamed
-- in place, so no row is copied: the two archives stay the same hypertables with
-- the same chunks, compression settings and policies.
CREATE TABLE "analytics_token_connections" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"cuid" text NOT NULL,
	"user_id" text NOT NULL,
	"provider" text NOT NULL,
	"base_url" text,
	"label" text NOT NULL,
	"token_encrypted" text NOT NULL,
	"reauth_required_at" timestamp with time zone,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "analytics_token_connections_cuid_unique" UNIQUE("cuid"),
	CONSTRAINT "analytics_token_connections_provider_check" CHECK ("provider" IN ('matomo', 'plausible', 'umami'))
);
--> statement-breakpoint
ALTER TABLE "analytics_token_connections" ADD CONSTRAINT "analytics_token_connections_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "analytics_token_connections_user_idx" ON "analytics_token_connections" USING btree ("user_id");
--> statement-breakpoint
ALTER TABLE "project_ga_properties" RENAME TO "project_analytics_sources";
--> statement-breakpoint
ALTER SEQUENCE "project_ga_properties_id_seq" RENAME TO "project_analytics_sources_id_seq";
--> statement-breakpoint
ALTER TABLE "project_analytics_sources" RENAME CONSTRAINT "project_ga_properties_pkey" TO "project_analytics_sources_pkey";
--> statement-breakpoint
ALTER TABLE "project_analytics_sources" RENAME CONSTRAINT "project_ga_properties_cuid_unique" TO "project_analytics_sources_cuid_unique";
--> statement-breakpoint
ALTER TABLE "project_analytics_sources" RENAME CONSTRAINT "project_ga_properties_project_id_projects_id_fk" TO "project_analytics_sources_project_id_projects_id_fk";
--> statement-breakpoint
ALTER TABLE "project_analytics_sources" RENAME CONSTRAINT "project_ga_properties_ga_connection_id_ga_connections_id_fk" TO "project_analytics_sources_ga_connection_id_ga_connections_id_fk";
--> statement-breakpoint
ALTER INDEX "project_ga_properties_project_unique" RENAME TO "project_analytics_sources_project_unique";
--> statement-breakpoint
ALTER TABLE "project_analytics_sources" RENAME COLUMN "property_id" TO "site_id";
--> statement-breakpoint
ALTER TABLE "project_analytics_sources" RENAME COLUMN "property_name" TO "site_name";
--> statement-breakpoint
-- Every existing row is a Google source; new rows have to say what they are.
ALTER TABLE "project_analytics_sources" ADD COLUMN "provider" text DEFAULT 'google' NOT NULL;
--> statement-breakpoint
ALTER TABLE "project_analytics_sources" ALTER COLUMN "provider" DROP DEFAULT;
--> statement-breakpoint
ALTER TABLE "project_analytics_sources" ADD COLUMN "token_connection_id" integer;
--> statement-breakpoint
-- The instance the site is on; null for Google and for the hosted services.
ALTER TABLE "project_analytics_sources" ADD COLUMN "base_url" text;
--> statement-breakpoint
ALTER TABLE "project_analytics_sources" ADD CONSTRAINT "project_analytics_sources_token_connection_id_fk" FOREIGN KEY ("token_connection_id") REFERENCES "public"."analytics_token_connections"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "project_analytics_sources" ADD CONSTRAINT "project_analytics_sources_provider_check" CHECK ("provider" IN ('google', 'matomo', 'plausible', 'umami'));
--> statement-breakpoint
-- At most one connection, of the kind the provider uses. Both may be null: a
-- disconnect that keeps the stored days clears the connection.
ALTER TABLE "project_analytics_sources" ADD CONSTRAINT "project_analytics_sources_connection_check" CHECK (
	("provider" = 'google' AND "token_connection_id" IS NULL) OR ("provider" <> 'google' AND "ga_connection_id" IS NULL)
);
--> statement-breakpoint
ALTER TABLE "ga_daily" RENAME TO "analytics_daily";
--> statement-breakpoint
ALTER TABLE "analytics_daily" RENAME COLUMN "project_ga_property_id" TO "project_analytics_source_id";
--> statement-breakpoint
ALTER TABLE "analytics_daily" ALTER COLUMN "engaged_sessions" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "analytics_daily" ALTER COLUMN "key_events" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "analytics_daily" ALTER COLUMN "revenue" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "analytics_daily" RENAME CONSTRAINT "ga_daily_project_ga_property_id_project_ga_properties_id_fk" TO "analytics_daily_source_id_fk";
--> statement-breakpoint
ALTER INDEX "ga_daily_unique" RENAME TO "analytics_daily_unique";
--> statement-breakpoint
ALTER INDEX "ga_daily_date_idx" RENAME TO "analytics_daily_date_idx";
--> statement-breakpoint
ALTER TABLE "ga_daily_landing_page" RENAME TO "analytics_daily_landing_page";
--> statement-breakpoint
ALTER TABLE "analytics_daily_landing_page" RENAME COLUMN "project_ga_property_id" TO "project_analytics_source_id";
--> statement-breakpoint
ALTER TABLE "analytics_daily_landing_page" ALTER COLUMN "engaged_sessions" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "analytics_daily_landing_page" ALTER COLUMN "key_events" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "analytics_daily_landing_page" ALTER COLUMN "revenue" DROP NOT NULL;
--> statement-breakpoint
-- The old name of this one was cut at 63 characters.
DO $$
DECLARE old_name text;
BEGIN
	SELECT conname INTO STRICT old_name FROM pg_constraint
	WHERE conrelid = 'analytics_daily_landing_page'::regclass AND contype = 'f' AND confrelid = 'project_analytics_sources'::regclass;
	EXECUTE format('ALTER TABLE "analytics_daily_landing_page" RENAME CONSTRAINT %I TO "analytics_daily_landing_page_source_id_fk"', old_name);
END $$;
--> statement-breakpoint
ALTER TABLE "analytics_daily_landing_page" RENAME CONSTRAINT "ga_daily_landing_page_page_id_pages_id_fk" TO "analytics_daily_landing_page_page_id_pages_id_fk";
--> statement-breakpoint
ALTER INDEX "ga_daily_landing_page_unique" RENAME TO "analytics_daily_landing_page_unique";
--> statement-breakpoint
ALTER INDEX "ga_daily_landing_page_page_idx" RENAME TO "analytics_daily_landing_page_page_idx";
--> statement-breakpoint
ALTER INDEX "ga_daily_landing_page_page_id_idx" RENAME TO "analytics_daily_landing_page_page_id_idx";
--> statement-breakpoint
ALTER INDEX "ga_daily_landing_page_date_idx" RENAME TO "analytics_daily_landing_page_date_idx";
