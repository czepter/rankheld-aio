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

  it("forwards SSR cookies and defaults data so a direct/refresh load doesn't crash or show stale-empty", () => {
    expect(source).toContain('useRequestHeaders(["cookie"])');
    expect(source).toContain("default: () =>");
  });

  it("offers un-pinning a manually assigned keyword", () => {
    expect(source).toContain("groupId: null");
  });

  it("only shows the remove action for manually-pinned keywords, not rule-matched ones", () => {
    expect(source).toContain("row.groupIsManual");
    expect(source).toContain("v-if=\"row.groupIsManual === 'manual'\"");
  });

  it("offers a bulk fetch-frequency action for the group's keywords", () => {
    expect(source).toContain("/tracked-keywords/bulk-frequency");
    expect(source).toContain("SERP_FETCH_FREQUENCIES");
  });

  it("renders the shared data table instead of a plain list", () => {
    expect(source).toContain("AppPrototypeDataTable");
  });

  it("surfaces the ranking URL and a cannibalization signal per keyword", () => {
    expect(source).toContain("cell-rankingUrl");
    expect(source).toContain("cannibalizationUrls");
  });

  it("uses i18n for all page copy, not hardcoded German", () => {
    expect(source).toMatch(/\$t\(|t\(/);
    expect(source).not.toContain("Aus Gruppe entfernen");
    expect(source).not.toContain("Regelbasiert");
  });
});
