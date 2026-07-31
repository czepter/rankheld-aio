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

  // Two `it.skip` stubs whose bodies were `expect(true).toBe(true)` used to
  // sit here — "should discover pages from property sitemap" and "should skip
  // pages that fail validation". Both subjects are covered for real, against
  // a database, in
  // server/workers/processors/__tests__/page-discovery.characterization.itest.ts
  // (the sitemap/sitemap-index fetch paths and the SSRF-rejection branch on
  // the sitemap boundary). Deleted rather than left standing: a stub that
  // asserts nothing still counts as a passing test in every coverage tool,
  // which is how this codebase came to believe five guards it did not have.
});
