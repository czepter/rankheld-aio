-- Seitenvergleich: one analysis of a tracked keyword's own page against one or two
-- other pages. Append-only snapshots; every analysis stays openable. Rows are only
-- updated while the run is in progress, and the paid backlink reads are appended.
CREATE TABLE "page_comparisons" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"cuid" text NOT NULL,
	"project_id" integer NOT NULL,
	"tracked_keyword_id" bigint NOT NULL,
	"keyword" text NOT NULL,
	"device" text NOT NULL,
	"location_code" integer NOT NULL,
	"language_code" text NOT NULL,
	"status" text DEFAULT 'running' NOT NULL,
	"serp_date" date,
	"serp_context" jsonb,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "page_comparisons_cuid_unique" UNIQUE("cuid"),
	CONSTRAINT "page_comparisons_status_check" CHECK ("status" IN ('running','done','partial','failed')),
	CONSTRAINT "page_comparisons_device_check" CHECK ("device" IN ('desktop','mobile'))
);
--> statement-breakpoint
ALTER TABLE "page_comparisons" ADD CONSTRAINT "page_comparisons_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_comparisons" ADD CONSTRAINT "page_comparisons_tracked_keyword_id_tracked_keywords_id_fk" FOREIGN KEY ("tracked_keyword_id") REFERENCES "public"."tracked_keywords"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "page_comparisons_keyword_created_idx" ON "page_comparisons" USING btree ("tracked_keyword_id","created_at" DESC);--> statement-breakpoint
CREATE INDEX "page_comparisons_project_created_idx" ON "page_comparisons" USING btree ("project_id","created_at" DESC);--> statement-breakpoint
CREATE UNIQUE INDEX "page_comparisons_one_running" ON "page_comparisons" USING btree ("tracked_keyword_id") WHERE "status" = 'running';--> statement-breakpoint
CREATE TABLE "page_comparison_pages" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"cuid" text NOT NULL,
	"comparison_id" bigint NOT NULL,
	"project_id" integer NOT NULL,
	"slot" smallint NOT NULL,
	"role" text NOT NULL,
	"url" text NOT NULL,
	"final_url" text,
	"domain" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"status_reason" text,
	"http_status" smallint,
	"rendered" boolean DEFAULT false NOT NULL,
	"rank" integer,
	"serp" jsonb,
	"signals" jsonb,
	"lighthouse" jsonb,
	"lighthouse_runs_done" smallint DEFAULT 0 NOT NULL,
	"score" jsonb,
	"score_total" smallint,
	"extraction_version" integer NOT NULL,
	"score_version" integer NOT NULL,
	"fetched_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "page_comparison_pages_cuid_unique" UNIQUE("cuid"),
	CONSTRAINT "page_comparison_pages_slot_check" CHECK ("slot" BETWEEN 0 AND 2),
	CONSTRAINT "page_comparison_pages_role_check" CHECK (("slot" = 0) = ("role" = 'own') AND "role" IN ('own','rival')),
	CONSTRAINT "page_comparison_pages_status_check" CHECK ("status" IN ('queued','fetching','lighthouse','done','blocked','failed'))
);
--> statement-breakpoint
ALTER TABLE "page_comparison_pages" ADD CONSTRAINT "page_comparison_pages_comparison_id_page_comparisons_id_fk" FOREIGN KEY ("comparison_id") REFERENCES "public"."page_comparisons"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_comparison_pages" ADD CONSTRAINT "page_comparison_pages_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "page_comparison_pages_comparison_slot_unique" ON "page_comparison_pages" USING btree ("comparison_id","slot");--> statement-breakpoint
CREATE INDEX "page_comparison_pages_project_idx" ON "page_comparison_pages" USING btree ("project_id");--> statement-breakpoint
CREATE TABLE "page_comparison_backlink_reads" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"page_id" bigint NOT NULL,
	"project_id" integer NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	"found" boolean NOT NULL,
	"backlinks" integer,
	"referring_domains" integer,
	"referring_pages" integer,
	"rank" integer,
	"backlinks_spam_score" integer,
	"cached" boolean DEFAULT false NOT NULL,
	"cost_usd" numeric(12, 8),
	"ledger_entry_id" bigint
);
--> statement-breakpoint
ALTER TABLE "page_comparison_backlink_reads" ADD CONSTRAINT "page_comparison_backlink_reads_page_id_page_comparison_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."page_comparison_pages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_comparison_backlink_reads" ADD CONSTRAINT "page_comparison_backlink_reads_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "page_comparison_backlink_reads_page_fetched_idx" ON "page_comparison_backlink_reads" USING btree ("page_id","fetched_at" DESC);
