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
  process.env.DATABASE_URL ??= "postgres://unset:unset@127.0.0.1:1/unset";
}

export const integrationDatabaseUrl = url;
