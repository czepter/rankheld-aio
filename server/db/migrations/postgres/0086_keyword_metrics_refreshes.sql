CREATE TABLE "keyword_metrics_refreshes" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"cuid" text NOT NULL,
	"project_id" integer NOT NULL,
	"created_by_user_id" text,
	"target" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"max_cost_usd" double precision,
	"batches" jsonb NOT NULL,
	"total" integer DEFAULT 0 NOT NULL,
	"done" integer DEFAULT 0 NOT NULL,
	"failed" integer DEFAULT 0 NOT NULL,
	"skipped_fresh" integer DEFAULT 0 NOT NULL,
	"cost_usd" double precision DEFAULT 0 NOT NULL,
	"next_batch" integer DEFAULT 0 NOT NULL,
	"in_flight_batch" integer,
	"worker_token" text,
	"error_code" text,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "keyword_metrics_refreshes_cuid_unique" UNIQUE("cuid")
);
--> statement-breakpoint
ALTER TABLE "keyword_metrics_refreshes" ADD CONSTRAINT "keyword_metrics_refreshes_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "keyword_metrics_refreshes" ADD CONSTRAINT "keyword_metrics_refreshes_created_by_user_id_user_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "keyword_metrics_refreshes_one_open_per_project" ON "keyword_metrics_refreshes" USING btree ("project_id") WHERE "keyword_metrics_refreshes"."status" in ('queued', 'running');--> statement-breakpoint
CREATE INDEX "keyword_metrics_refreshes_project_idx" ON "keyword_metrics_refreshes" USING btree ("project_id","id");
