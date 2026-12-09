-- Removes the "be sure" measure mode (migration 0039): the measure_mode column
-- of tracked_keywords and the two chain tables.
--
-- Hand-written like 0039 (drizzle-kit generate cannot be used here, meta/ holds
-- snapshots only up to 0006). Nothing here touches serp_measurements or
-- serp_rankings: every day that a chain closed already holds its finished
-- measurement there. What is dropped is the per-query audit trail of the
-- chains (positions of each query, outcome, stop reason), which has no reader
-- left. serp_measurement_queries goes first because it references the chains.
DROP TABLE IF EXISTS "serp_measurement_queries";
DROP TABLE IF EXISTS "serp_measurement_chains";

ALTER TABLE "tracked_keywords"
  DROP CONSTRAINT IF EXISTS "tracked_keywords_measure_mode_check",
  DROP COLUMN IF EXISTS "measure_mode";
