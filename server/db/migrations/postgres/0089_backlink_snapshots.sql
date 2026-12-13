-- The own-domain backlink archive (RANKH-54): one row per project and day with
-- the figures for all links, and the per-project switch (off by default).
ALTER TABLE "projects" ADD COLUMN "backlink_archive_interval" text DEFAULT 'off' NOT NULL;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "backlink_archive_version" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_backlink_archive_interval_check" CHECK ("backlink_archive_interval" IN ('off', 'weekly', 'daily'));--> statement-breakpoint
CREATE TABLE "backlink_snapshots" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"project_id" integer NOT NULL,
	"day" date NOT NULL,
	"source" text NOT NULL,
	"backlinks" bigint,
	"referring_domains" bigint,
	"referring_pages" bigint,
	"rank" integer,
	"backlinks_spam_score" integer,
	"target_spam_score" integer,
	"broken_backlinks" bigint,
	"broken_pages" bigint,
	"new_backlinks" bigint,
	"lost_backlinks" bigint,
	"new_referring_domains" bigint,
	"lost_referring_domains" bigint,
	"ledger_entry_id" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "backlink_snapshots_source_check" CHECK ("source" IN ('scheduled', 'manual', 'provider_history'))
);
--> statement-breakpoint
ALTER TABLE "backlink_snapshots" ADD CONSTRAINT "backlink_snapshots_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "backlink_snapshots" ADD CONSTRAINT "backlink_snapshots_ledger_entry_id_provider_cost_entries_id_fk" FOREIGN KEY ("ledger_entry_id") REFERENCES "public"."provider_cost_entries"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "backlink_snapshots_project_day_unique" ON "backlink_snapshots" USING btree ("project_id","day");
