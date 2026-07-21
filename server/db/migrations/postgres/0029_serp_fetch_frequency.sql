ALTER TABLE "tracked_keywords" ADD COLUMN IF NOT EXISTS "fetch_frequency" text NOT NULL DEFAULT 'medium';
ALTER TABLE "serp_keywords" ADD COLUMN IF NOT EXISTS "fetch_frequency" text NOT NULL DEFAULT 'medium';
