ALTER TABLE "audit_pages" ADD COLUMN "block_reason" text;--> statement-breakpoint
ALTER TABLE "audit_pages" ADD COLUMN "noindex" boolean;--> statement-breakpoint
ALTER TABLE "audit_pages" ADD COLUMN "has_app_root" boolean;--> statement-breakpoint
ALTER TABLE "audit_pages" ADD COLUMN "script_count" smallint;--> statement-breakpoint
CREATE TABLE "audit_findings" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"run_id" bigint NOT NULL,
	"project_id" integer NOT NULL,
	"check_id" text NOT NULL,
	"severity" text NOT NULL,
	"audit_page_id" bigint,
	"url" text NOT NULL,
	"value" jsonb NOT NULL,
	"group_key" text,
	"is_new" boolean,
	CONSTRAINT "audit_findings_run_id_audit_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."audit_runs"("id") ON DELETE cascade,
	CONSTRAINT "audit_findings_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade
);--> statement-breakpoint
CREATE UNIQUE INDEX "audit_findings_run_check_url_unique" ON "audit_findings" USING btree ("run_id","check_id","url");--> statement-breakpoint
CREATE INDEX "audit_findings_run_page_idx" ON "audit_findings" USING btree ("run_id","audit_page_id");
