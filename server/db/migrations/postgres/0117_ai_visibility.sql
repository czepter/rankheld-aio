-- KI-Sichtbarkeit (RANKH-110, ADR-015): settings, questions with their text
-- versions, weekly runs and one result per question version and engine.
-- Additive and re-runnable.
CREATE TABLE IF NOT EXISTS "ai_visibility_settings" (
	"project_id" integer PRIMARY KEY NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"location_code" integer NOT NULL,
	"language_code" text NOT NULL,
	"brand_name" text NOT NULL,
	"brand_variants" text[] DEFAULT '{}' NOT NULL,
	"cost_confirmed_at" timestamp with time zone,
	"cost_confirmed_by" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ai_visibility_questions" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"cuid" text NOT NULL,
	"project_id" integer NOT NULL,
	"state" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "ai_visibility_questions_cuid_unique" UNIQUE("cuid"),
	CONSTRAINT "ai_visibility_questions_state_check" CHECK ("state" IN ('active', 'paused'))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ai_visibility_question_versions" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"question_id" bigint NOT NULL,
	"project_id" integer NOT NULL,
	"text" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ai_visibility_runs" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"cuid" text NOT NULL,
	"project_id" integer NOT NULL,
	"period_start" date NOT NULL,
	"trigger" text NOT NULL,
	"state" text DEFAULT 'running' NOT NULL,
	"skip_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "ai_visibility_runs_cuid_unique" UNIQUE("cuid"),
	CONSTRAINT "ai_visibility_runs_trigger_check" CHECK ("trigger" IN ('weekly', 'initial')),
	CONSTRAINT "ai_visibility_runs_state_check" CHECK ("state" IN ('running', 'done', 'skipped'))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ai_visibility_results" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"run_id" bigint NOT NULL,
	"project_id" integer NOT NULL,
	"question_version_id" bigint NOT NULL,
	"engine" text NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"mentioned" boolean,
	"linked" boolean,
	"answer_text" text,
	"sources" jsonb,
	"failure_code" text,
	"provider_task_id" text,
	"tag" text NOT NULL,
	"posted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"checked_at" timestamp with time zone,
	"cost_usd" numeric(14, 8),
	CONSTRAINT "ai_visibility_results_state_check" CHECK ("state" IN ('pending', 'done', 'no_answer', 'failed')),
	CONSTRAINT "ai_visibility_results_verdict_check" CHECK ("state" = 'done' OR ("mentioned" IS NULL AND "linked" IS NULL))
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "ai_visibility_settings" ADD CONSTRAINT "ai_visibility_settings_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "ai_visibility_questions" ADD CONSTRAINT "ai_visibility_questions_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "ai_visibility_question_versions" ADD CONSTRAINT "ai_visibility_question_versions_question_id_ai_visibility_quest" FOREIGN KEY ("question_id") REFERENCES "public"."ai_visibility_questions"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "ai_visibility_question_versions" ADD CONSTRAINT "ai_visibility_question_versions_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "ai_visibility_runs" ADD CONSTRAINT "ai_visibility_runs_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "ai_visibility_results" ADD CONSTRAINT "ai_visibility_results_run_id_ai_visibility_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."ai_visibility_runs"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "ai_visibility_results" ADD CONSTRAINT "ai_visibility_results_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "ai_visibility_results" ADD CONSTRAINT "ai_visibility_results_question_version_id_ai_visibility_questio" FOREIGN KEY ("question_version_id") REFERENCES "public"."ai_visibility_question_versions"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_visibility_questions_project_idx" ON "ai_visibility_questions" USING btree ("project_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_visibility_question_versions_question_idx" ON "ai_visibility_question_versions" USING btree ("question_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_visibility_question_versions_project_idx" ON "ai_visibility_question_versions" USING btree ("project_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ai_visibility_runs_project_period_unique" ON "ai_visibility_runs" USING btree ("project_id","period_start");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_visibility_runs_running_idx" ON "ai_visibility_runs" USING btree ("created_at") WHERE "state" = 'running';
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ai_visibility_results_run_version_engine_unique" ON "ai_visibility_results" USING btree ("run_id","question_version_id","engine");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ai_visibility_results_provider_task_unique" ON "ai_visibility_results" USING btree ("provider_task_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_visibility_results_project_idx" ON "ai_visibility_results" USING btree ("project_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_visibility_results_version_idx" ON "ai_visibility_results" USING btree ("question_version_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_visibility_results_pending_idx" ON "ai_visibility_results" USING btree ("posted_at") WHERE "state" = 'pending';
