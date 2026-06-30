import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
// import { processPageDiscovery } from "./page-discovery";

describe("processPageDiscovery", () => {
  it("does not record page discovery as blank page state events", () => {
    const source = readFileSync(
      new URL("./page-discovery.ts", import.meta.url),
      "utf8",
    );

    expect(source).not.toContain(".insert(pageStateEvents)");
  });

  it.skip("should discover pages from property sitemap", async () => {
    // TODO: Implement test
    expect(true).toBe(true);
  });

  it.skip("should skip pages that fail validation", async () => {
    // TODO: Implement test
    expect(true).toBe(true);
  });
});
