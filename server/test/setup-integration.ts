import { resolveTestDatabaseUrlIdempotent } from "./env";

/**
 * Runs before the test module graph is imported. server/db/index.ts reads
 * DATABASE_URL and opens its connection at import time, so the rewrite must
 * happen here rather than inside a beforeAll hook.
 *
 * This setupFile re-runs once per test file. Integration test files share a
 * single process (see vitest.config.ts poolOptions) so that truncateAll()
 * calls don't race across concurrently-executing files — which means
 * process.env, being OS-process-global, still has DATABASE_URL rewritten
 * from the previous file by the time this runs again. Use the idempotent
 * resolver so that legitimate, already-applied rewrite isn't mistaken for a
 * misconfiguration.
 */
const url = resolveTestDatabaseUrlIdempotent();

if (url) {
  process.env.DATABASE_URL = url;
} else {
  // Unconditional assignment (`=`, not `??=`): if TEST_DATABASE_URL is unset
  // but DATABASE_URL happens to be set — a fresh clone/worktree with no
  // .env, or any shell that exports DATABASE_URL for other tooling — `??=`
  // would leave DATABASE_URL pointed at whatever it already was, which can
  // be the developer's real dev database. The integration project must
  // never inherit a dev DATABASE_URL, so this always overwrites it with a
  // placeholder that only ever resolves to a refused connection.
  // describeIntegration (server/test/harness.ts) is what makes suites skip
  // before they'd ever try to use this placeholder.
  process.env.DATABASE_URL = "postgres://unset:unset@127.0.0.1:1/unset";
}

/**
 * Cap each test file's connection pool at one.
 *
 * Vitest isolates modules per file, so every integration test file re-imports
 * #server/db and opens a SEPARATE pool, and none of them are closed. At
 * postgres-js's default of 10 that is up to 500 connections for a 50-file run
 * against a server allowing 100 — the run starts failing partway through with
 * "select current_database()" errors, TRUNCATE failures and refused
 * connections. Those look like a corrupted or crashing database, which is how
 * this was repeatedly misread as an environment problem.
 *
 * Must be set here, before the module graph loads, for the same reason the
 * DATABASE_URL rewrite is: #server/db opens its pool at import time.
 */
process.env.DB_POOL_MAX = "1";

export const integrationDatabaseUrl = url;
