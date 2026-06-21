CREATE INDEX IF NOT EXISTS "gsc_daily_query_annotation_timeline_idx"
  ON "gsc_daily_query" ("project_gsc_property_id", "query", "date");

CREATE INDEX IF NOT EXISTS "gsc_daily_page_annotation_timeline_idx"
  ON "gsc_daily_page" ("project_gsc_property_id", "page_url", "date");
