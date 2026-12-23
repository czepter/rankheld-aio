-- Monthly spend cap per account: what an account was charged per UTC day, and
-- the owner of an open reservation. Re-runnable. Table, column and index are new;
-- the foreign key on spend_reservations.project_id changes from CASCADE to SET NULL.
-- No foreign key on user_id on purpose: a deleted account must neither block
-- nor break a booking in flight.
CREATE TABLE IF NOT EXISTS "account_spend_daily" (
	"day" date NOT NULL,
	"user_id" text NOT NULL,
	"charged_usd" numeric(14, 8) DEFAULT 0 NOT NULL,
	CONSTRAINT "account_spend_daily_day_user_id_pk" PRIMARY KEY("day","user_id")
);
--> statement-breakpoint
ALTER TABLE "spend_reservations" ADD COLUMN IF NOT EXISTS "owner_id" text;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "spend_reservations_open_owner_idx" ON "spend_reservations" USING btree ("owner_id") WHERE "state" = 'open';
--> statement-breakpoint
-- The open reservation of a deleted project keeps counting for its owner.
ALTER TABLE "spend_reservations" DROP CONSTRAINT IF EXISTS "spend_reservations_project_id_projects_id_fk";
--> statement-breakpoint
ALTER TABLE "spend_reservations" ADD CONSTRAINT "spend_reservations_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
-- The running UTC month, from the project rollups. Projects deleted this month
-- are missing, and a transferred project counts for its current owner.
INSERT INTO "account_spend_daily" ("day", "user_id", "charged_usd")
SELECT d."day", p."user_id", sum(d."charged_usd")
  FROM "provider_cost_daily" d
  JOIN "projects" p ON p."id" = d."project_id"
 WHERE d."day" >= date_trunc('month', now() AT TIME ZONE 'UTC')::date
   AND p."user_id" IS NOT NULL
 GROUP BY d."day", p."user_id"
HAVING sum(d."charged_usd") <> 0
ON CONFLICT DO NOTHING;
