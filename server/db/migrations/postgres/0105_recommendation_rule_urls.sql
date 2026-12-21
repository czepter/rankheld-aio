-- The URLs an on-page recommendation counts (RANKH-95), written by the same
-- query as the count so a list of them always matches it. Null for rules that
-- count no pages, and until the project is computed again. Non-destructive and
-- re-runnable.
ALTER TABLE "recommendation_rules" ADD COLUMN IF NOT EXISTS "urls" jsonb;
