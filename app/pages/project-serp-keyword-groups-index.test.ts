import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const source = readFileSync(
  fileURLToPath(
    new URL("./project/[project]/serp-tracking/keywords/groups/index.vue", import.meta.url),
  ),
  "utf8",
);

describe("tracked keyword groups index page", () => {
  it("is an auth-guarded app-layout page", () => {
    expect(source).toContain('middleware: "auth"');
    expect(source).toContain('layout: "app"');
  });

  it("fetches the groups list", () => {
    expect(source).toContain("/tracked-keyword-groups");
  });

  it("renders a card grid, not a table", () => {
    expect(source).toContain("grid");
    expect(source).not.toContain("<table");
  });

  it("opens TrackedKeywordGroupForm to create a group", () => {
    expect(source).toContain("TrackedKeywordGroupForm");
  });

  it("links each card to the group detail route", () => {
    expect(source).toContain("keywords/groups/");
  });
});
