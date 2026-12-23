-- Project share links: one link with the areas the owner ticked. The target
-- check of 0108 already holds for them, a project has no target.
-- Non-destructive and re-runnable.
ALTER TABLE "project_share_links" ADD COLUMN IF NOT EXISTS "areas" text[];
--> statement-breakpoint
ALTER TABLE "project_share_links" DROP CONSTRAINT IF EXISTS "project_share_links_view_check";
--> statement-breakpoint
ALTER TABLE "project_share_links" ADD CONSTRAINT "project_share_links_view_check" CHECK ("project_share_links"."view" IN ('serp_keyword', 'serp_group', 'serp_overview', 'project'));
--> statement-breakpoint
ALTER TABLE "project_share_links" DROP CONSTRAINT IF EXISTS "project_share_links_areas_check";
--> statement-breakpoint
ALTER TABLE "project_share_links" ADD CONSTRAINT "project_share_links_areas_check" CHECK (("project_share_links"."areas" IS NOT NULL) = ("project_share_links"."view" = 'project') AND ("project_share_links"."areas" IS NULL OR (cardinality("project_share_links"."areas") > 0 AND "project_share_links"."areas" <@ ARRAY['search_performance', 'serp_tracking', 'onpage']::text[])));
