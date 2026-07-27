import { expect, it } from "vitest";
import { sql } from "drizzle-orm";

import { db } from "#server/db";
import { describeIntegration } from "#server/test/harness";
import { parseDatabaseName } from "#server/test/env";

describeIntegration("integration harness", () => {
  it("connects to the test database, not the dev database", async () => {
    // TEST_DATABASE_URL differs by environment (e.g. `app_test` in CI vs
    // whatever a developer names their local test database), so the
    // expected name is parsed from it rather than hardcoded — otherwise
    // this canary, whose entire purpose is to prove the database wiring is
    // right, would be the first thing to fail in CI. Reuses the same
    // parsing server/test/env.ts uses to validate TEST_DATABASE_URL, so
    // there is exactly one place that knows how to pull a database name out
    // of a Postgres URL.
    const expectedName = parseDatabaseName(process.env.TEST_DATABASE_URL ?? "");
    expect(expectedName).toMatch(/_test$/);

    const rows = await db.execute<{ current_database: string }>(
      sql`select current_database()`,
    );
    expect(rows[0]?.current_database).toMatch(/_test$/);
    expect(rows[0]?.current_database).toBe(expectedName);
  });

  it("has the projects table from migrations", async () => {
    const rows = await db.execute<{ count: string }>(
      sql`select count(*)::text as count from projects`,
    );
    expect(rows[0]?.count).toBeDefined();
  });
});
