ALTER TABLE "pages" ADD COLUMN IF NOT EXISTS "first_seen_date" date;
--> statement-breakpoint
UPDATE "pages" AS p
SET "first_seen_date" = COALESCE(
  (SELECT MIN(gdp."date") FROM "gsc_daily_page" gdp WHERE gdp."page_id" = p."id"),
  p."last_seen_date"
)
WHERE p."first_seen_date" IS NULL;
