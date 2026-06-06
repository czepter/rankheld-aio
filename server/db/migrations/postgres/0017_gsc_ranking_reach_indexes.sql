CREATE INDEX IF NOT EXISTS "gsc_daily_query_ranking_reach_idx"
ON "gsc_daily_query" USING btree ("project_gsc_property_id", "date", "query", "position")
WHERE "position" <= 10;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "gsc_daily_query_country_ranking_reach_idx"
ON "gsc_daily_query_country" USING btree ("project_gsc_property_id", "country", "date", "query", "position")
WHERE "position" <= 10;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "gsc_daily_page_ranking_reach_idx"
ON "gsc_daily_page" USING btree ("project_gsc_property_id", "date", "page_url", "position")
WHERE "position" <= 10;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "gsc_daily_page_country_ranking_reach_idx"
ON "gsc_daily_page_country" USING btree ("project_gsc_property_id", "country", "date", "page_url", "position")
WHERE "position" <= 10;
