import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const source = readFileSync(
  fileURLToPath(
    new URL(
      "./project/[project]/serp-tracking/keywords/index.vue",
      import.meta.url,
    ),
  ),
  "utf8",
);

describe("keywords page SSE auto-refresh", () => {
  it("subscribes to project events", () => {
    expect(source).toContain("useProjectEvents(");
  });

  it("watches for serp-measurement-complete and debounces a refresh", () => {
    expect(source).toContain("serp-measurement-complete");
    expect(source).toMatch(/setTimeout\(\s*\(\)\s*=>\s*{\s*refresh\(\)/);
  });

  it("clears the debounce timer on unmount", () => {
    expect(source).toContain("onBeforeUnmount");
    expect(source).toContain("clearTimeout");
  });
});
