-- worker_task_event.repo.ts#listBySerpKeywordId filters on the JSONB
-- expression `(summary->>'serpKeywordId')::int`. No index could serve that:
-- the existing indexes are on created_at/task_name/status, and a b-tree on
-- the whole `summary` jsonb does not help an extraction cast either. Every
-- call to the DataForSEO admin keyword-tasks panel therefore sequentially
-- scanned worker_task_events, a table that grows with every job the worker
-- layer runs.
--
-- Indexing the expression itself is what the planner can actually use, and
-- it is the cheaper of the two options the review named -- promoting
-- serpKeywordId to a real column would need a backfill of every historical
-- row plus a write-path change in every producer of a summary.
--
-- `created_at DESC, id DESC` trails the expression so the index also serves
-- the query's ORDER BY, matching that query's (now tie-broken) sort.
CREATE INDEX IF NOT EXISTS "worker_task_events_serp_keyword_id_idx"
  ON "worker_task_events" (((summary->>'serpKeywordId')::int), "created_at" DESC, "id" DESC)
  WHERE summary->>'serpKeywordId' IS NOT NULL;
