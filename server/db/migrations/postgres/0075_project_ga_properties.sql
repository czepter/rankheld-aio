CREATE TABLE "project_ga_properties" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"cuid" text NOT NULL,
	"project_id" integer NOT NULL,
	"ga_connection_id" integer,
	"property_id" text NOT NULL,
	"property_name" text NOT NULL,
	"account_name" text,
	"currency" text,
	"time_zone" text,
	"backfill_months" integer DEFAULT 14 NOT NULL,
	"backfill_status" text DEFAULT 'queued' NOT NULL,
	"last_sync_at" timestamp,
	"last_sync_status" text,
	"last_sync_notes" jsonb,
	"disconnected_at" timestamp with time zone,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "project_ga_properties_cuid_unique" UNIQUE("cuid")
);
--> statement-breakpoint
ALTER TABLE "project_ga_properties" ADD CONSTRAINT "project_ga_properties_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "project_ga_properties" ADD CONSTRAINT "project_ga_properties_ga_connection_id_ga_connections_id_fk" FOREIGN KEY ("ga_connection_id") REFERENCES "public"."ga_connections"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "project_ga_properties_project_unique" ON "project_ga_properties" USING btree ("project_id");
