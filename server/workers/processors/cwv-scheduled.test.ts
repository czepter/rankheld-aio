import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";

describe("cwv-scheduled processor", () => {
  it("samples pages by SQL last seen date order", () => {
    // sub-project 5 (workers-onto-service-layer): the `desc(pages.lastSeenDate)`
    // query moved out of this processor into
    // `page.repo.ts#sampleByProjectOrderedByLastSeen` — the processor is now a
    // thin adapter with no db import at all, so the SQL-ordering assertion
    // that used to read this file's own source now reads the repository it
    // delegates to.
    const source = readFileSync(
      new URL("../../repositories/page.repo.ts", import.meta.url),
      "utf8",
    );

    expect(source).toContain("desc(pages.lastSeenDate)");
    expect(source).not.toContain(".orderBy((t) =>");
  });

  it("should be importable", async () => {
    const { processCwvScheduled } = await import("./cwv-scheduled");
    expect(processCwvScheduled).toBeDefined();
  });
});
