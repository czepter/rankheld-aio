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

/**
 * Close this test file's #server/db pool when the file finishes.
 *
 * DB_POOL_MAX=1 above only bounds each file's pool to a single connection;
 * it does not close it. Vitest isolates modules per file, so every
 * integration file that imports #server/db opens its own postgres-js client,
 * and nothing was closing them — 78 files leaked 78 never-released backends
 * for the life of the run, each holding a file descriptor on the Postgres
 * server. Once enough accumulated, the server started refusing to open new
 * files at all (SQLSTATE 53000 / insufficient_resources, out of
 * `relmapper.c`), which surfaced as unrelated-looking "select
 * current_database()" and TRUNCATE failures partway through the run.
 *
 * This reads the client straight off `globalThis.__dbClient`, which
 * server/test/harness.ts sets at module scope from `db.$client` (public on
 * the drizzle-orm postgres-js instance). This file itself never imports
 * #server/db. Two things were tried and rejected first:
 *
 * - A module-scope static import of #server/db from this setup file:
 *   rejected because #server/db opens its pool at import time, so this
 *   would open a pool for every integration file, including Redis-only ones
 *   that never touch Postgres (server/utils/__tests__/metrics.itest.ts,
 *   rate-limiter.itest.ts), and would do so before the DATABASE_URL rewrite
 *   above has even run.
 * - A dynamic `await import("#server/db")` inside afterAll: this was tried
 *   and measured to be unsafe. The assumption that Vitest's per-file module
 *   isolation makes a dynamic re-import resolve to the same instance the
 *   test file itself imported does not hold in practice — in a full-project
 *   run, closing the pool this way broke every file after the first, all
 *   failing immediately on "select current_database()", meaning the dynamic
 *   import was reaching a pool shared with (or reused from) a different
 *   file rather than the current one.
 *
 * Registering from harness.ts works because every integration test file
 * statically imports it (verified across all 78 server/**\/*.itest.ts
 * files), which puts the assignment in the exact same per-file module graph
 * — and therefore the exact same isolated globalThis — as this setupFile.
 * Reading `globalThis.__dbClient` sidesteps module-resolution/caching
 * semantics entirely: Vitest resets globalThis per isolated test file, so
 * this is always exactly the client harness.ts registered for the current
 * file (undefined if a file never imports harness.ts's db-touching path —
 * not currently the case, but the `?.` keeps it a correct no-op if it ever
 * is).
 */
afterAll(async () => {
  await globalThis.__dbClient?.end({ timeout: 5 });
});
