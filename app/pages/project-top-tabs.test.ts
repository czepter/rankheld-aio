import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const projectPages = [
  "app/pages/project/[project]/index.vue",
  "app/pages/project/[project]/search-console/queries.vue",
  "app/pages/project/[project]/search-console/groups/index.vue",
  "app/pages/project/[project]/search-console/pages/index.vue",
  "app/pages/project/[project]/onpage/pages/index.vue",
  "app/pages/project/[project]/onpage/pages/groups/index.vue",
  "app/pages/project/[project]/onpage/cwv.vue",
  "app/pages/project/[project]/settings/syncs.vue",
];

describe("project top tabs", () => {
  it("keeps project pages free of the redundant horizontal tab navigation", () => {
    for (const page of projectPages) {
      expect(readFileSync(page, "utf8")).not.toContain("AppPrototypeTabs");
    }
  });
});
