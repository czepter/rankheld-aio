-- Extends serp_rankings/keyword_search_volume with DataForSEO payload data
-- the parser previously discarded on the floor. See
-- server/workers/lib/serp/dataforseo.ts parseSerpPayload for what's now kept.
-- `items` jsonb elements also gain OPTIONAL keys (description/breadcrumb/
-- rankAbsolute/isFeaturedSnippet/highlighted/links) — historical rows lack
-- them; readers must treat every new item key as possibly absent.
ALTER TABLE "serp_rankings"
  ADD COLUMN IF NOT EXISTS "feature_items" jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS "se_results_count" integer,
  ADD COLUMN IF NOT EXISTS "check_url" text,
  ADD COLUMN IF NOT EXISTS "item_types" text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS "spell_correction" text,
  ADD COLUMN IF NOT EXISTS "refinement_chips" text[] NOT NULL DEFAULT '{}';

ALTER TABLE "keyword_search_volume"
  ADD COLUMN IF NOT EXISTS "competition" text,
  ADD COLUMN IF NOT EXISTS "low_top_of_page_bid" real,
  ADD COLUMN IF NOT EXISTS "high_top_of_page_bid" real;
