ALTER TABLE "cwv_runs" ADD COLUMN "ttfb" real;--> statement-breakpoint
ALTER TABLE "cwv_runs" ADD COLUMN "speed_index" real;--> statement-breakpoint
ALTER TABLE "cwv_runs" ADD COLUMN "tbt" real;--> statement-breakpoint
ALTER TABLE "cwv_runs" ADD COLUMN "tti" real;--> statement-breakpoint
-- Read by no code: the device is chosen per run, not per project.
ALTER TABLE "projects" DROP COLUMN "cwv_device_profile";--> statement-breakpoint
CREATE TABLE "cwv_run_details" (
	"project_id" integer NOT NULL,
	"page_id" integer NOT NULL,
	"device" text NOT NULL,
	"run_cuid" text NOT NULL,
	"captured_at" timestamp with time zone NOT NULL,
	"failed_audits" jsonb DEFAULT '[]'::jsonb NOT NULL,
	CONSTRAINT "cwv_run_details_pk" PRIMARY KEY("page_id","device"),
	CONSTRAINT "cwv_run_details_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade,
	CONSTRAINT "cwv_run_details_page_id_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."pages"("id") ON DELETE cascade
);--> statement-breakpoint
CREATE INDEX "cwv_run_details_project_idx" ON "cwv_run_details" USING btree ("project_id");
