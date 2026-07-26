import { resolveTestDatabaseUrl } from "./env";

/**
 * Runs before the test module graph is imported. server/db/index.ts reads
 * DATABASE_URL and opens its connection at import time, so the rewrite must
 * happen here rather than inside a beforeAll hook.
 */
const url = resolveTestDatabaseUrl();

if (url) {
  process.env.DATABASE_URL = url;
} else {
  process.env.DATABASE_URL ??= "postgres://unset:unset@127.0.0.1:1/unset";
}

export const integrationDatabaseUrl = url;
