-- Public share links for single page views. Only the SHA-256 of the token is
-- stored; the token itself is shown once, as a link. The target column that is
-- set follows the view. Non-destructive and re-runnable.
CREATE TABLE IF NOT EXISTS "project_share_links" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"cuid" text NOT NULL,
	"project_id" integer NOT NULL,
	"view" text NOT NULL,
	"tracked_keyword_id" bigint,
	"tracked_keyword_group_id" bigint,
	"period_days" integer NOT NULL,
	"locale" text NOT NULL,
	"token_sha256" text NOT NULL,
	"expires_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"last_accessed_at" timestamp with time zone,
	"created_by" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "project_share_links_cuid_unique" UNIQUE("cuid"),
	CONSTRAINT "project_share_links_view_check" CHECK ("project_share_links"."view" IN ('serp_keyword', 'serp_group', 'serp_overview')),
	CONSTRAINT "project_share_links_target_check" CHECK (("project_share_links"."tracked_keyword_id" IS NOT NULL) = ("project_share_links"."view" = 'serp_keyword') AND ("project_share_links"."tracked_keyword_group_id" IS NOT NULL) = ("project_share_links"."view" = 'serp_group')),
	CONSTRAINT "project_share_links_period_check" CHECK ("project_share_links"."period_days" IN (28, 90, 365)),
	CONSTRAINT "project_share_links_locale_check" CHECK ("project_share_links"."locale" IN ('de', 'en'))
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "project_share_links" ADD CONSTRAINT "project_share_links_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "project_share_links" ADD CONSTRAINT "project_share_links_tracked_keyword_id_tracked_keywords_id_fk" FOREIGN KEY ("tracked_keyword_id") REFERENCES "public"."tracked_keywords"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "project_share_links" ADD CONSTRAINT "project_share_links_tracked_keyword_group_id_fk" FOREIGN KEY ("tracked_keyword_group_id") REFERENCES "public"."tracked_keyword_groups"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "project_share_links" ADD CONSTRAINT "project_share_links_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "project_share_links_token_sha256_unique" ON "project_share_links" USING btree ("token_sha256");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "project_share_links_project_idx" ON "project_share_links" USING btree ("project_id","created_at");
