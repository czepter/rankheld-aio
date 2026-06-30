import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";

describe("cwv-scheduled processor", () => {
  it("samples pages by SQL last seen date order", () => {
    const source = readFileSync(
      new URL("./cwv-scheduled.ts", import.meta.url),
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
