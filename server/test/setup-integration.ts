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

export const integrationDatabaseUrl = url;
