CREATE TABLE "worker_task_events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"cuid" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"source" text NOT NULL,
	"event_type" text NOT NULL,
	"task_name" text NOT NULL,
	"queue_name" text,
	"job_id" text,
	"cron_expression" text,
	"triggered_by" text,
	"project_id" integer,
	"project_gsc_property_id" integer,
	"page_id" integer,
	"status" text DEFAULT 'pending' NOT NULL,
	"duration_ms" integer,
	"attempts" integer,
	"summary" jsonb,
	"error_message" text,
	CONSTRAINT "worker_task_events_cuid_unique" UNIQUE("cuid")
);
--> statement-breakpoint
ALTER TABLE "worker_task_events" ADD CONSTRAINT "worker_task_events_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "worker_task_events" ADD CONSTRAINT "worker_task_events_project_gsc_property_id_project_gsc_properties_id_fk" FOREIGN KEY ("project_gsc_property_id") REFERENCES "public"."project_gsc_properties"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "worker_task_events" ADD CONSTRAINT "worker_task_events_page_id_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."pages"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "worker_task_events_created_at_idx" ON "worker_task_events" USING btree ("created_at" DESC);
--> statement-breakpoint
CREATE INDEX "worker_task_events_task_created_at_idx" ON "worker_task_events" USING btree ("task_name","created_at" DESC);
--> statement-breakpoint
CREATE INDEX "worker_task_events_status_created_at_idx" ON "worker_task_events" USING btree ("status","created_at" DESC);
