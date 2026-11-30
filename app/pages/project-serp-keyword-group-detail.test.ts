import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (path: string) =>
  readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");

const source = read(
  "./project/[project]/serp-tracking/keywords/groups/[groupId].vue",
);
const table = read("../components/app/SerpGroupKeywordTable.vue");
const frequency = read("../components/app/SerpGroupFrequency.vue");

describe("tracked keyword group detail page", () => {
  it("is an auth-guarded app-layout page", () => {
    expect(source).toContain('middleware: "auth"');
    expect(source).toContain('layout: "app"');
  });

  it("fetches the group detail by route param", () => {
    expect(source).toContain("route.params.groupId");
    expect(source).toContain("/tracked-keyword-groups/");
  });

  it("forwards SSR cookies and keeps a failed load apart from an empty group", () => {
    expect(source).toContain('useRequestHeaders(["cookie"])');
    expect(source).not.toContain("default: () =>");
    expect(source).toContain('kind="error"');
    expect(source).toContain('kind="notfound"');
  });

  it("offers un-pinning a manually assigned keyword", () => {
    expect(source).toContain("groupId: null");
  });

  it("only shows the remove action for manually-pinned keywords, not rule-matched ones", () => {
    expect(table).toContain('v-if="row.groupIsManual"');
    expect(table).toContain("serp.groups.detail.ruleBasedLabel");
    expect(source).toContain('@remove="removeFromGroup"');
  });

  it("offers a bulk fetch-frequency action for the group's keywords", () => {
    expect(frequency).toContain("/tracked-keywords/bulk-frequency");
    expect(frequency).toContain("SERP_FETCH_FREQUENCIES");
    expect(source).toContain("<AppSerpGroupFrequency");
  });

  it("says when a removal or a bulk change failed", () => {
    expect(source).toContain("detail.serpGroup.removeError");
    expect(frequency).toContain("detail.serpGroup.frequencyError");
    expect(frequency).toContain('role="alert"');
  });

  it("surfaces the ranking URL and a cannibalization signal per keyword", () => {
    expect(table).toContain("<AppRankingPageCell");
    expect(table).toContain("cannibalizationUrls");
  });

  it("uses i18n for all page copy, not hardcoded German", () => {
    expect(source).toMatch(/\$t\(|t\(/);
    for (const file of [source, table, frequency]) {
      expect(file).not.toContain("Aus Gruppe entfernen");
      expect(file).not.toContain("Regelbasiert");
    }
  });
});
