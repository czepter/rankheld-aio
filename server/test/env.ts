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

  const databaseName = testUrl.split("/").pop()?.split("?")[0] ?? "";
  if (!databaseName.endsWith("_test")) {
    throw new Error(
      `TEST_DATABASE_URL must name a database ending in _test (got "${databaseName}"). ` +
        "The Postgres instance is shared with other projects and the harness truncates tables.",
    );
  }

  return testUrl;
}
