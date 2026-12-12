-- One claim per project and day for the backlink archive cron (RANKH-54): the
-- row exists before the paid request is sent, so a retried or restarted job
-- never pays twice for a request that may have been billed.
CREATE TABLE "backlink_archive_runs" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"project_id" integer NOT NULL,
	"day" date NOT NULL,
	"state" text NOT NULL,
	"code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "backlink_archive_runs_state_check" CHECK ("state" IN ('started', 'done', 'failed', 'skipped_disabled', 'skipped_spend', 'skipped_not_activated', 'skipped_provider'))
);
--> statement-breakpoint
ALTER TABLE "backlink_archive_runs" ADD CONSTRAINT "backlink_archive_runs_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "backlink_archive_runs_project_day_unique" ON "backlink_archive_runs" USING btree ("project_id","day");
