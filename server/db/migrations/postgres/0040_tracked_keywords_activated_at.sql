-- When a tracking last became active, so that a paused unit is not measured
-- and not reported as "Messung ausgeblieben" for the days it was paused.
--
-- A query is one request to Google through DataForSEO, a measurement is the
-- stored result of a unit for one day. The reconcile sweep that writes the
-- placeholder "Messung ausgeblieben" needs the moment from which a unit counts
-- as continuously measured again, otherwise it writes wrong placeholders for
-- the days before a reactivation.
--
-- Hand-written like 0038/0039: drizzle-kit generate cannot be used here.
-- Backfill is a single UPDATE (no DELETE): existing rows take their creation
-- time. created_at is `timestamp` without time zone; the cast to timestamptz
-- states the assumption that it was written in UTC instead of following the
-- session time zone.
--
-- Locking: ADD COLUMN without a default is metadata only. The UPDATE rewrites
-- every row once and SET NOT NULL scans the table under a short ACCESS
-- EXCLUSIVE lock. tracked_keywords holds one row per project and keyword, so
-- this is small and needs no NOT VALID / VALIDATE detour.
--
-- No extra index: the EXISTS check on active trackings reads
-- tracked_keywords_serp_keyword_idx and filters `active` on the few rows of a
-- unit.
ALTER TABLE "tracked_keywords"
  ADD COLUMN IF NOT EXISTS "activated_at" timestamp with time zone;

UPDATE "tracked_keywords"
  SET "activated_at" = "created_at" AT TIME ZONE 'UTC'
  WHERE "activated_at" IS NULL;

ALTER TABLE "tracked_keywords"
  ALTER COLUMN "activated_at" SET DEFAULT now(),
  ALTER COLUMN "activated_at" SET NOT NULL;
