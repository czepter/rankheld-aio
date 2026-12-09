-- A project's own third-party profiles (e.g. instagram.com/brand), stored in
-- the normal form of shared/utils/own-profiles.ts. Organic SERP results on
-- these addresses count as the project's own; matching happens at read time,
-- so nothing is backfilled.
ALTER TABLE "projects"
  ADD COLUMN IF NOT EXISTS "own_profile_urls" text[] NOT NULL DEFAULT '{}';
