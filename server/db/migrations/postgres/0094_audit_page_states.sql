-- The traffic light per page, check and audit run, kept beyond the pruning of
-- a run's pages and findings (RANKH-91).
ALTER TABLE "audit_runs" ADD COLUMN "judged_checks" jsonb;--> statement-breakpoint
CREATE TABLE "audit_page_states" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"run_id" bigint NOT NULL,
	"project_id" integer NOT NULL,
	"url" text NOT NULL,
	"red" jsonb NOT NULL,
	"yellow" jsonb NOT NULL,
	"unchecked" jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "audit_page_states" ADD CONSTRAINT "audit_page_states_run_id_audit_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."audit_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_page_states" ADD CONSTRAINT "audit_page_states_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "audit_page_states_run_url_unique" ON "audit_page_states" USING btree ("run_id","url");--> statement-breakpoint
CREATE INDEX "audit_page_states_project_url_idx" ON "audit_page_states" USING btree ("project_id","url");--> statement-breakpoint
ALTER TABLE "audit_schedules" ADD COLUMN "notify_on_worsening" boolean DEFAULT false NOT NULL;
