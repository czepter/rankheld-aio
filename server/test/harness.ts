import { sql } from "drizzle-orm";
import { describe } from "vitest";

import { db } from "#server/db";
import { resolveTestDatabaseUrlIdempotent } from "./env";
import { resetFactorySequence } from "./factories";

declare global {
  var __dbClient: typeof db.$client | undefined;
}

/**
 * Stash the raw postgres-js client on globalThis so
 * server/test/setup-integration.ts can close it in a per-test-file afterAll.
 *
 * This lives here, in the test harness, rather than in server/db/index.ts:
 * production code should not carry a global that exists purely for the test
 * teardown to find. harness.ts is a safe place to do it from because every
 * integration test file imports it *statically* (verified: all 78
 * server/**\/*.itest.ts files have a top-level `from ".../harness"` import),
 * which puts this assignment in the exact same per-file module graph — and
 * therefore the exact same isolated globalThis — as both the test file and
 * setup-integration.ts's setupFile execution. That's what makes reading it
 * back off globalThis reliable, unlike a dynamic `await import("#server/db")`
 * from the setup file: a dynamic import is not guaranteed to resolve to the
 * current file's isolated module instance, and doing that closed a pool
 * still in use by a different test file (every file after the first started
 * failing on "select current_database()" immediately). Reading the
 * reference straight off globalThis sidesteps module-resolution/caching
 * semantics entirely: it is always exactly the client this module's own
 * top-level code just imported into the current file's isolated global
 * scope.
 */
globalThis.__dbClient = db.$client;

/**
 * Root application tables reachable from every fixture the harness currently
 * creates (server/test/factories.ts touches user, projects, gsc_connections,
 * project_gsc_properties, gsc_daily). Postgres TRUNCATE ... CASCADE follows
 * the full foreign-key graph transitively, so listing "user" and "projects"
 * here is sufficient to also clear every table that (directly or indirectly)
 * references them — e.g. sessions, accounts, sync_jobs/sync_events, all
 * gsc_daily_* variants, pages, snapshots, tracked_keywords, etc. — even
 * though those tables are not spelled out below. Verified against the actual
 * FK graph in the rankheld_aio_test database (55 tables total).
 *
 * serp_keywords, serp_rankings, serp_task_log and keyword_search_volume are
 * listed explicitly (rather than relying on cascade) because they are NOT
 * project-scoped — serp_keywords is a shared technical unit keyed on
 * (normalized_keyword, location, language, device), and keyword_search_volume
 * matches it by those same columns with no FK at all. Nothing about
 * truncating "projects" or "user" reaches them, so a fixture that inserts
 * into either leaves rows behind across tests unless they're named here.
 * tracked_keywords, tracked_keyword_groups, tracked_keyword_group_rules,
 * tracked_competitors and tracked_competitor_declines are NOT listed
 * separately — they all carry a project_id FK back to `projects`, so
 * TRUNCATE ... CASCADE on "projects" already clears them.
 *
 * Deliberately NOT covered because no current fixture touches them or
 * anything that cascades from them: dataforseo_locations,
 * dataforseo_languages, verification. Add them here if a fixture starts
 * inserting into that part of the graph.
 *
 * `drizzle_migrations` is deliberately absent: truncating it would force a
 * re-migration mid-run.
 */
const TABLES = [
  // Bing Webmaster. All cascade from "projects"/"user"; named so a sync log,
  // a stored week or a submission never survives into another test.
  "bing_url_submissions",
  "bing_link_counts_daily",
  "bing_crawl_issue_daily",
  "bing_crawl_daily",
  "bing_page_weekly",
  "bing_query_weekly",
  "bing_traffic_daily",
  "bing_sync_runs",
  "project_bing_sites",
  "bing_connections",
  // Projekt-Mitglieder (RANKH-81). Cascade from "projects"/"user".
  "project_members",
  "project_invitations",
  "project_share_links",
  // Teams (ADR-013). Cascade from "user".
  "team_members",
  "team_invitations",
  "teams",
  // Seitenvergleich. They cascade from "projects"; named so an analysis never
  // survives into another test.
  "page_comparison_backlink_reads",
  "page_comparison_pages",
  "page_comparisons",
  "audit_lighthouse_runs",
  "cwv_run_details",
  // Page-level search opportunities (RANKH-66). Cascades from "projects".
  "search_opportunities",
  "recommendation_steps",
  "recommendation_cards",
  "recommendation_rules",
  "recommendation_runs",
  "mcp_project_contexts",
  "performance_annotation_keywords",
  "performance_annotation_pages",
  "performance_annotations",
  "gsc_daily_query",
  "gsc_daily_page",
  "gsc_daily",
  "sync_jobs",
  "sync_events",
  "project_gsc_properties",
  "gsc_connections",
  // Google Analytics (RANKH-65). They cascade from "projects"/"user" too;
  // named so a fixture that inserts into them can never leave rows behind.
  "analytics_daily_landing_page",
  "analytics_daily",
  "project_analytics_sources",
  "analytics_token_connections",
  "ga_connections",
  "projects",
  "user",
  "serp_task_log",
  "serp_measurements",
  "serp_rankings",
  "serp_own_positions",
  "serp_keyword_frequency_changes",
  "serp_keywords",
  "keyword_search_volume",
  // Added for sub-project 5: dataforseo_locations/dataforseo_languages have
  // no FK back to `projects`/`user`, so TRUNCATE ... CASCADE on those roots
  // never reaches them. worker_task_events is NOT listed here — it carries
  // an FK to `projects` (ON DELETE SET NULL), and TRUNCATE ... CASCADE
  // truncates any referencing table regardless of the FK's delete action, so
  // it is already cleared via the "projects" truncation above.
  "dataforseo_locations",
  "dataforseo_languages",
  // ADDITIVE (sub-project 5, workers-onto-service-layer): mcp_oauth_clients'
  // only FK (created_by_user_id) is ON DELETE SET NULL to `user`, and
  // admin_mcp_invocations has no FK back to `projects`/`user` at all — so
  // TRUNCATE ... CASCADE on those roots never reaches either table. Listed
  // explicitly, same reasoning as dataforseo_locations/dataforseo_languages
  // above. mcp_oauth_consents/mcp_oauth_authorization_codes/
  // mcp_oauth_refresh_tokens/mcp_tool_invocations are NOT listed: all four
  // carry an ON DELETE CASCADE FK to `user`, so truncating "user" already
  // clears them.
  "mcp_oauth_clients",
  "admin_mcp_invocations",
  // Cascades from "user"; named so a key never survives into another test.
  "mcp_api_keys",
  // Provider gateway (ADR-010). The two rollups have no foreign key at all and
  // the other three cascade from projects/user; all five are named so a ledger
  // row never survives into another test.
  "provider_charges",
  "provider_cost_entries",
  "provider_cost_daily",
  "provider_actual_daily",
  "account_spend_daily",
  "provider_response_cache",
  // Spend limits (RANKH-43). The project tables cascade from projects/user;
  // named so a limit, reservation or withheld day never survives into another
  // test. instance_settings has no foreign key to a truncated root.
  "instance_settings",
  "account_quotas",
  "account_invitations",
  "project_spend_limits",
  "spend_reservations",
  "spend_skips",
  "serp_day_withheld",
  // Keyword research (RANKH-49). Both cascade from projects; named so a kept
  // metric or a history row never survives into another test.
  "project_keyword_metrics",
  "research_searches",
  // Saved keywords (RANKH-50). All four cascade from projects; named so a tag,
  // a saved keyword or a refresh run never survives into another test.
  "keyword_tags",
  "saved_keywords",
  "saved_keyword_tags",
  "keyword_metrics_refreshes",
  // On-demand result page previews (RANKH-51). Both cascade from projects; named
  // so a preview never survives into another test.
  "serp_previews",
  "serp_preview_reads",
  // RANKH-62: all three cascade from projects / project_gsc_properties; named
  // so a rule or rollup row never survives into another test.
  "project_brand_rules",
  "gsc_brand_daily",
  "gsc_brand_rollup_state",
  // Cascade from "projects"; named so a key or its log never survives into
  // another test.
  "indexnow_url_state",
  "indexnow_submissions",
  "indexnow_keys",
  // Backlink archive (RANKH-54). Both cascade from projects; named so a
  // snapshot or a claim never survives into another test.
  "backlink_snapshots",
  "backlink_archive_runs",
  "research_search_answers",
  "page_targets",
  "audit_page_states",
  "domain_metrics",
  "domain_watches",
  "project_checklists",
  // No foreign key: the progress row outlives its user (RANKH-109).
  "account_deletions",
  // KI-Sichtbarkeit (RANKH-110). All cascade from "projects".
  "ai_visibility_results",
  "ai_visibility_runs",
  "ai_visibility_question_versions",
  "ai_visibility_questions",
  "ai_visibility_settings",
] as const;

/**
 * Pure guard: throws unless the given database name is a test database.
 * Factored out of truncateAll() so it can be unit tested without a live
 * connection — see server/test/__tests__/harness.test.ts.
 */
export function assertTestDatabase(databaseName: string): void {
  if (!databaseName.endsWith("_test")) {
    throw new Error(
      `Refusing to truncate database "${databaseName}": truncateAll() only runs ` +
        "against databases whose name ends in _test. The Postgres instance is " +
        "shared with other projects; this check protects them from accidental " +
        "data loss if truncateAll() is ever imported outside the integration " +
        "test project.",
    );
  }
}

/**
 * Verifies the LIVE connection (not env vars) points at a test database
 * before truncating. This is deliberately stronger than re-checking
 * DATABASE_URL: it stays correct even if DATABASE_URL is rewritten, unset,
 * or drifts from what the pool actually connected to at import time.
 */
async function assertConnectedToTestDatabase(): Promise<void> {
  const rows = await db.execute<{ current_database: string }>(
    sql`select current_database()`,
  );
  const databaseName = rows[0]?.current_database ?? "";
  assertTestDatabase(databaseName);
}

export async function truncateAll() {
  await assertConnectedToTestDatabase();
  await db.execute(
    sql.raw(
      `TRUNCATE TABLE ${TABLES.map((t) => `"${t}"`).join(", ")} RESTART IDENTITY CASCADE`,
    ),
  );
  /* Production ships with amounts off for users. The tests of paid routes read
     prices and charges, so a clean database starts with them on; a test of the
     units-only mode turns the setting off itself. */
  await db.execute(
    sql`INSERT INTO "instance_settings" ("key", "value") VALUES ('spend.ownersSeeAmounts', 'true'::jsonb)`,
  );
}

export async function withCleanDb<T>(fn: () => Promise<T>): Promise<T> {
  await truncateAll();
  resetFactorySequence();
  return fn();
}

/**
 * describe() that skips loudly when the harness is not configured. In CI,
 * resolveTestDatabaseUrl throws instead, so a missing database fails the build.
 *
 * server/test/setup-integration.ts (a Vitest setupFile) rewrites
 * process.env.DATABASE_URL to TEST_DATABASE_URL before a test file's module
 * graph is imported, so that db/index.ts connects to the test database. By
 * the time this function runs (inside a test file, at collection time),
 * that rewrite has already happened — so DATABASE_URL legitimately equals
 * TEST_DATABASE_URL. Use the idempotent resolver so that expected equality
 * isn't mistaken for the misconfiguration resolveTestDatabaseUrl guards
 * against.
 */
export const describeIntegration: typeof describe = ((
  name: string,
  fn: () => void,
) => {
  const url = resolveTestDatabaseUrlIdempotent();
  if (!url) {
    console.warn(`[integration] skipping "${name}" — TEST_DATABASE_URL unset`);
    return describe.skip(name, fn);
  }
  return describe(name, fn);
}) as typeof describe;
