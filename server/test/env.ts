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

  let databaseName = "";
  try {
    // Parse properly rather than splitting on "/": a naive split-then-strip
    // takes the last "/"-delimited segment before removing the query string,
    // so a query value containing a slash (e.g. "?options=/x_test") can smuggle
    // a fake "_test" tail past the guard while the real path names another
    // project's database. URL parsing keeps path and query separate, and a
    // trailing slash in the path is stripped so it doesn't falsely reject a
    // valid database name.
    databaseName = new URL(testUrl).pathname.replace(/^\/+|\/+$/g, "");
  } catch {
    // Unparseable URL: fail closed. Leaving databaseName as "" below causes
    // the _test-suffix check to reject it, same as any other invalid name.
    databaseName = "";
  }
  if (!databaseName.endsWith("_test")) {
    throw new Error(
      `TEST_DATABASE_URL must name a database ending in _test (got "${databaseName}"). ` +
        "The Postgres instance is shared with other projects and the harness truncates tables.",
    );
  }

  return testUrl;
}
