import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const projectPages = [
  "app/pages/project/[project]/index.vue",
  "app/pages/project/[project]/queries.vue",
  "app/pages/project/[project]/groups/index.vue",
  "app/pages/project/[project]/pages/index.vue",
  "app/pages/project/[project]/pages/groups/index.vue",
  "app/pages/project/[project]/cwv.vue",
  "app/pages/project/[project]/settings/syncs.vue",
];

describe("project top tabs", () => {
  it("keeps project pages free of the redundant horizontal tab navigation", () => {
    for (const page of projectPages) {
      expect(readFileSync(page, "utf8")).not.toContain("AppPrototypeTabs");
    }
  });
});
