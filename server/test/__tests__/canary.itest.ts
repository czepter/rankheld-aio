import { describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";

import { db } from "#server/db";

describe("integration harness", () => {
  it("connects to the test database, not the dev database", async () => {
    const rows = await db.execute<{ current_database: string }>(
      sql`select current_database()`,
    );
    expect(rows[0]?.current_database).toBe("rankheld_aio_test");
  });

  it("has the projects table from migrations", async () => {
    const rows = await db.execute<{ count: string }>(
      sql`select count(*)::text as count from projects`,
    );
    expect(rows[0]?.count).toBeDefined();
  });
});
