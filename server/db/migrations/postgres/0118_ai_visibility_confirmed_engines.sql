-- KI-Sichtbarkeit (RANKH-129): which AI searches a project's cost confirmation
-- named. Only those are asked. Additive and re-runnable.
ALTER TABLE "ai_visibility_settings" ADD COLUMN IF NOT EXISTS "cost_confirmed_engines" text[] DEFAULT '{}' NOT NULL;
--> statement-breakpoint
-- Backfill rule: a confirmed project gets the sorted distinct AI searches of
-- the first run created at or after its confirmation that has results. Only
-- that run asked what the user had agreed to: a later run may already have
-- asked an AI search an admin switched on afterwards, and that one must wait
-- for a new confirmation. Results with a failure_code 'spend_limit:%' do not
-- count: they were refused and never paid, so they prove nothing. A project
-- without such results stays '{}': every switched-on AI search waits for a new
-- confirmation (rather confirm again than cause costs nobody agreed to). Rows
-- that already hold a list are left alone.
UPDATE "ai_visibility_settings" AS s
SET "cost_confirmed_engines" = ARRAY(
	SELECT DISTINCT r."engine"
	FROM "ai_visibility_results" AS r
	WHERE r."run_id" = (
		SELECT u."id"
		FROM "ai_visibility_runs" AS u
		WHERE u."project_id" = s."project_id"
			AND u."created_at" >= s."cost_confirmed_at"
			AND EXISTS (
				SELECT 1 FROM "ai_visibility_results" AS c
				WHERE c."run_id" = u."id"
					AND (c."failure_code" IS NULL OR c."failure_code" NOT LIKE 'spend_limit:%')
			)
		ORDER BY u."created_at", u."id"
		LIMIT 1
	)
		AND (r."failure_code" IS NULL OR r."failure_code" NOT LIKE 'spend_limit:%')
	ORDER BY r."engine"
)
WHERE s."cost_confirmed_at" IS NOT NULL
	AND s."cost_confirmed_engines" = '{}';
