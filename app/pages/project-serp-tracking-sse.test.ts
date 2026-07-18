import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const pagePath = "app/pages/project/[project]/settings/serp-tracking.vue";

describe("SERP tracking settings SSE wiring", () => {
  it("subscribes to project events and refreshes on serp-measurement-complete", () => {
    const source = readFileSync(pagePath, "utf8");
    expect(source).toContain("useProjectEvents(");
    expect(source).toContain("serp-measurement-complete");
  });
});
