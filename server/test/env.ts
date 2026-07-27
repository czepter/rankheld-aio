/**
 * Resolves the integration-test database URL.
 *
 * The harness TRUNCATEs every table it knows about, and the developer's
 * Postgres instance is shared across several projects' databases. Two guards
 * stand between a typo and someone else's data: the URL must differ from
 * DATABASE_URL, and the database name must end in _test.
 *
 * A missing URL is tolerated locally (suites skip loudly) but fatal in CI,
 * where a silent skip would let a refactor land green while verifying nothing.
 */
/**
 * Parses the database name out of a Postgres connection URL. Parses properly
 * rather than splitting on "/": a naive split-then-strip takes the last
 * "/"-delimited segment before removing the query string, so a query value
 * containing a slash (e.g. "?options=/x_test") can smuggle a fake "_test"
 * tail past callers while the real path names another project's database.
 * URL parsing keeps path and query separate, and a trailing slash in the
 * path is stripped so it doesn't falsely reject a valid database name.
 *
 * Returns "" on an unparseable URL (fail-closed for callers that reject an
 * empty name) rather than throwing, so it can also be used by callers that
 * just want the name for display/comparison, e.g. the CI canary test that
 * asserts the live connection matches the configured TEST_DATABASE_URL.
 */
export function parseDatabaseName(url: string): string {
  try {
    return new URL(url).pathname.replace(/^\/+|\/+$/g, "");
  } catch {
    return "";
  }
}

/**
 * Validates that `testUrl` names a database ending in `_test`.
 *
 * Throws (fail-closed) on an unparseable URL or a name not ending in _test.
 * Shared by resolveTestDatabaseUrl and resolveTestDatabaseUrlIdempotent so
 * the name check can never be skipped on either path.
 */
function assertTestDatabaseName(testUrl: string): void {
  const databaseName = parseDatabaseName(testUrl);
  if (!databaseName.endsWith("_test")) {
    throw new Error(
      `TEST_DATABASE_URL must name a database ending in _test (got "${databaseName}"). ` +
        "The Postgres instance is shared with other projects and the harness truncates tables.",
    );
  }
}

export function resolveTestDatabaseUrl(
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  const testUrl = env.TEST_DATABASE_URL?.trim();
  const devUrl = env.DATABASE_URL?.trim();

  if (!testUrl) {
    if (env.CI === "true") {
      throw new Error(
        "TEST_DATABASE_URL is required in CI. Integration tests must not be skipped silently.",
      );
    }
    return null;
  }

  if (devUrl && testUrl === devUrl) {
    throw new Error(
      "TEST_DATABASE_URL must not equal DATABASE_URL. Integration tests truncate every table.",
    );
  }

  assertTestDatabaseName(testUrl);

  return testUrl;
}

/**
 * Same resolution as resolveTestDatabaseUrl, but tolerant of being called
 * after server/test/setup-integration.ts has already rewritten
 * process.env.DATABASE_URL to TEST_DATABASE_URL.
 *
 * That rewrite happens once per test file (it has to run before db/index.ts
 * opens its connection). When integration test files share a single process
 * — which they must, to avoid concurrent files truncating the same tables —
 * process.env is shared OS-process state, so the rewrite from an earlier
 * file is still in place when a later file's setup runs. At that point
 * DATABASE_URL legitimately equals TEST_DATABASE_URL, and re-running
 * resolveTestDatabaseUrl's mismatch guard against that intentional equality
 * would throw a false positive. Detect the already-rewritten case up front
 * and short-circuit to it; anything else (unset, not yet rewritten, wrong
 * suffix) still goes through the full, unweakened resolveTestDatabaseUrl().
 */
export function resolveTestDatabaseUrlIdempotent(
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  const testUrl = env.TEST_DATABASE_URL?.trim();
  const devUrl = env.DATABASE_URL?.trim();

  if (testUrl && devUrl === testUrl) {
    // The DATABASE_URL-equality guard is intentionally skipped here (that's
    // the whole point of this function) but every other check still
    // applies: fail closed on an unparseable URL and require the _test
    // suffix, same as resolveTestDatabaseUrl.
    assertTestDatabaseName(testUrl);
    return testUrl;
  }

  return resolveTestDatabaseUrl(env);
}
