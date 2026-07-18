import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("processSerpEnqueue daily-cron active guard (regression)", () => {
  it("filters the daily-cron branch to active serp_keywords only", () => {
    const source = readFileSync(
      "server/workers/processors/serp-enqueue.ts",
      "utf8",
    );
    // The branch with no explicit ids (daily cron) must filter on active=true —
    // this is the actual cost lever behind the admin pause toggle. If this
    // string disappears, pausing a keyword in the admin UI silently stops
    // working (the daily cron would keep fetching it).
    expect(source).toContain("eq(serpKeywords.active, true)");
  });
});
