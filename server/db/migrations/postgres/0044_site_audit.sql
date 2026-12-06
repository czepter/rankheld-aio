CREATE TABLE "audit_runs" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"cuid" text NOT NULL,
	"project_id" integer NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"stop_reason" text,
	"trigger" text NOT NULL,
	"created_by" text,
	"options" jsonb NOT NULL,
	"start_url" text NOT NULL,
	"scope_hosts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"started_at" timestamp,
	"finished_at" timestamp,
	"heartbeat_at" timestamp,
	"cancel_requested_at" timestamp,
	"worker_token" text,
	"resume_count" integer DEFAULT 0 NOT NULL,
	"pages_crawled" integer DEFAULT 0 NOT NULL,
	"pages_failed" integer DEFAULT 0 NOT NULL,
	"urls_skipped_robots" integer DEFAULT 0 NOT NULL,
	"urls_skipped_excluded" integer DEFAULT 0 NOT NULL,
	"urls_dropped" integer DEFAULT 0 NOT NULL,
	"frontier_remaining" integer DEFAULT 0 NOT NULL,
	"rendered_pages" integer DEFAULT 0 NOT NULL,
	"waited_ms" integer DEFAULT 0 NOT NULL,
	"is_complete" boolean DEFAULT false NOT NULL,
	"block_reason" text,
	"error_message" text,
	"summary" jsonb,
	"pruned_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "audit_runs_cuid_unique" UNIQUE("cuid"),
	CONSTRAINT "audit_runs_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade,
	CONSTRAINT "audit_runs_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null
);--> statement-breakpoint
CREATE UNIQUE INDEX "audit_runs_one_active_per_project" ON "audit_runs" USING btree ("project_id") WHERE "status" in ('queued', 'running');--> statement-breakpoint
CREATE INDEX "audit_runs_project_idx" ON "audit_runs" USING btree ("project_id","id");--> statement-breakpoint
CREATE TABLE "audit_pages" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"run_id" bigint NOT NULL,
	"url" text NOT NULL,
	"page_id" integer,
	"source" text NOT NULL,
	"crawl_result" text NOT NULL,
	"status_code" integer,
	"redirect_to" text,
	"error_code" text,
	"response_time_ms" integer,
	"content_type" text,
	"content_bytes" integer,
	"title" text,
	"canonical_url" text,
	"meta_robots" text,
	"x_robots_tag" text,
	"meta_description" text,
	"h1_count" smallint,
	"h1_texts" jsonb,
	"heading_sequence" text,
	"word_count" integer,
	"content_hash" text,
	"image_count" integer,
	"images_missing_alt" integer,
	"canonical_header" text,
	"internal_link_count" integer,
	"external_link_count" integer,
	"html_truncated" boolean,
	"rendered" boolean DEFAULT false NOT NULL,
	"in_sitemap" boolean DEFAULT false NOT NULL,
	"click_depth" integer,
	"inbound_internal_links" integer DEFAULT 0 NOT NULL,
	"fetched_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "audit_pages_run_id_audit_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."audit_runs"("id") ON DELETE cascade,
	CONSTRAINT "audit_pages_page_id_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."pages"("id") ON DELETE set null
);--> statement-breakpoint
CREATE UNIQUE INDEX "audit_pages_run_url_unique" ON "audit_pages" USING btree ("run_id","url");--> statement-breakpoint
CREATE INDEX "audit_pages_run_id_idx" ON "audit_pages" USING btree ("run_id","id");--> statement-breakpoint
CREATE INDEX "audit_pages_run_depth_idx" ON "audit_pages" USING btree ("run_id","click_depth");--> statement-breakpoint
CREATE INDEX "audit_pages_page_idx" ON "audit_pages" USING btree ("page_id");--> statement-breakpoint
CREATE TABLE "audit_links" (
	"run_id" bigint NOT NULL,
	"from_page_id" bigint NOT NULL,
	"to_url" text NOT NULL,
	"to_page_id" bigint,
	"anchor" text DEFAULT '' NOT NULL,
	"rel" text DEFAULT '' NOT NULL,
	CONSTRAINT "audit_links_from_page_id_audit_pages_id_fk" FOREIGN KEY ("from_page_id") REFERENCES "public"."audit_pages"("id") ON DELETE cascade
);--> statement-breakpoint
CREATE INDEX "audit_links_from_idx" ON "audit_links" USING btree ("from_page_id");--> statement-breakpoint
CREATE INDEX "audit_links_run_target_idx" ON "audit_links" USING btree ("run_id","to_page_id");--> statement-breakpoint
CREATE TABLE "audit_frontier" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"run_id" bigint NOT NULL,
	"url" text NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"priority" smallint NOT NULL,
	"depth" integer DEFAULT 0 NOT NULL,
	"source" text NOT NULL,
	"in_sitemap" boolean DEFAULT false NOT NULL,
	CONSTRAINT "audit_frontier_run_id_audit_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."audit_runs"("id") ON DELETE cascade
);--> statement-breakpoint
CREATE UNIQUE INDEX "audit_frontier_run_url_unique" ON "audit_frontier" USING btree ("run_id","url");--> statement-breakpoint
CREATE INDEX "audit_frontier_next_idx" ON "audit_frontier" USING btree ("run_id","state","priority","depth","id");--> statement-breakpoint
CREATE TABLE "audit_schedules" (
	"project_id" integer PRIMARY KEY NOT NULL,
	"frequency" text NOT NULL,
	"options" jsonb NOT NULL,
	"next_run_at" timestamp NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"last_skip_reason" text,
	"last_skipped_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "audit_schedules_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade
);
