-- Quota of one account across the projects it owns. No row, or a null value,
-- means unlimited, so there is no backfill. Non-destructive and re-runnable.
CREATE TABLE IF NOT EXISTS "account_quotas" (
	"user_id" text PRIMARY KEY NOT NULL,
	"weekly_measurements" integer,
	"monthly_spend_usd" numeric(12, 2),
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "account_quotas_weekly_measurements_check" CHECK ("account_quotas"."weekly_measurements" >= 0)
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "account_quotas" ADD CONSTRAINT "account_quotas_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "account_quotas" ADD CONSTRAINT "account_quotas_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
