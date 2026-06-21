import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

describe("performance annotation query indexes", () => {
  it("defines target-first GSC daily indexes for annotation timeline lookups", () => {
    const schema = readFileSync(
      resolve(import.meta.dirname, "schema.postgres.ts"),
      "utf8",
    );
    const migration = readFileSync(
      resolve(
        import.meta.dirname,
        "migrations/postgres/0022_annotation_timeline_target_indexes.sql",
      ),
      "utf8",
    );

    expect(schema).toContain("gscDailyQueryTargetDateIdx");
    expect(schema).toContain("gscDailyPageTargetDateIdx");
    expect(migration).toContain(
      "gsc_daily_query_annotation_timeline_idx",
    );
    expect(migration).toContain(
      "gsc_daily_page_annotation_timeline_idx",
    );
  });
});
