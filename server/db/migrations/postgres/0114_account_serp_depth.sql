-- SERP depth per account (RANKH-106). Both columns are nullable without a
-- default: null means the instance value (DATAFORSEO_SERP_DEPTH), so existing
-- accounts and invitations that are still open behave as before. Additive and
-- re-runnable.
ALTER TABLE "account_quotas" ADD COLUMN IF NOT EXISTS "serp_depth" integer;
--> statement-breakpoint
ALTER TABLE "account_invitations" ADD COLUMN IF NOT EXISTS "serp_depth" integer;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "account_quotas" ADD CONSTRAINT "account_quotas_serp_depth_check" CHECK ("account_quotas"."serp_depth" BETWEEN 10 AND 100 AND "account_quotas"."serp_depth" % 10 = 0);
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "account_invitations" ADD CONSTRAINT "account_invitations_serp_depth_check" CHECK ("account_invitations"."serp_depth" BETWEEN 10 AND 100 AND "account_invitations"."serp_depth" % 10 = 0);
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
