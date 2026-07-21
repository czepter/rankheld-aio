import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const source = readFileSync(
  fileURLToPath(
    new URL(
      "./project/[project]/serp-tracking/keywords/groups/[groupId].vue",
      import.meta.url,
    ),
  ),
  "utf8",
);

describe("tracked keyword group detail page", () => {
  it("is an auth-guarded app-layout page", () => {
    expect(source).toContain('middleware: "auth"');
    expect(source).toContain('layout: "app"');
  });

  it("fetches the group detail by route param", () => {
    expect(source).toContain("route.params.groupId");
    expect(source).toContain("/tracked-keyword-groups/");
  });

  it("offers un-pinning a manually assigned keyword", () => {
    expect(source).toContain("groupId: null");
  });

  it("only shows the remove action for manually-pinned keywords, not rule-matched ones", () => {
    expect(source).toContain("k.groupIsManual");
    expect(source).toContain('v-if="k.groupIsManual"');
  });

  it("offers a bulk fetch-frequency action for the group's keywords", () => {
    expect(source).toContain("/tracked-keywords/bulk-frequency");
    expect(source).toContain("SERP_FETCH_FREQUENCIES");
  });
});
