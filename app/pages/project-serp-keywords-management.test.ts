import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const source = readFileSync(
  fileURLToPath(
    new URL("./project/[project]/serp-tracking/keywords/index.vue", import.meta.url),
  ),
  "utf8",
);

describe("keywords management page", () => {
  it("is an auth-guarded app-layout page", () => {
    expect(source).toContain('middleware: "auth"');
    expect(source).toContain('layout: "app"');
  });

  it("reuses TrackKeywordDialog instead of a duplicate inline form", () => {
    expect(source).toContain("TrackKeywordDialog");
    expect(source).not.toContain("<textarea");
  });

  it("fetches the tracked-keywords list and pages options", () => {
    expect(source).toContain("/tracked-keywords");
    expect(source).toContain("/pages/options");
  });

  it("supports search filtering", () => {
    expect(source).toContain("search");
  });

  it("supports sorting by position", () => {
    expect(source).toContain("sort");
  });

  it("wires deactivate/reactivate via the PATCH endpoint", () => {
    expect(source).toContain("PATCH");
    expect(source).toContain("active");
  });

  it("separates active and inactive keywords into distinct sections", () => {
    expect(source).toContain("inactiveSectionTitle");
  });

  it("uses i18n for all page copy, not hardcoded German", () => {
    expect(source).toMatch(/\$t\(|t\(/);
  });

  it("fetches available groups and offers a group-assignment column", () => {
    expect(source).toContain("/tracked-keyword-groups");
    expect(source).toContain("columns.group");
  });

  it("binds the group dropdown's value to the keyword's resolved group so it reflects state after refresh", () => {
    expect(source).toContain(':value="keywordById(row.id as string)?.groupId ?? \'\'"');
  });

  it("distinguishes rule-matched groups from manual pins in the dropdown", () => {
    expect(source).toContain("groupIsManual");
  });

  it("offers a fetch-frequency selector per keyword", () => {
    expect(source).toContain("setFrequency");
    expect(source).toContain("SERP_FETCH_FREQUENCIES");
    expect(source).toContain("fetchFrequency");
  });

  it("surfaces the ranking URL and a cannibalization signal per keyword", () => {
    expect(source).toContain("cell-rankingUrl");
    expect(source).toContain("cannibalizationUrls");
  });
});
