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

  it("wires deactivate/reactivate via the bulk-active endpoint", () => {
    expect(source).toContain("bulk-active");
    expect(source).toContain("onBulkActive");
  });

  it("supports bulk selection and wires the bulk endpoints", () => {
    expect(source).toContain("AppKeywordBulkActionBar");
    expect(source).toContain("selectedIds");
    expect(source).toContain("bulk-group");
    expect(source).toContain("bulk-target-page");
    expect(source).toContain("bulk-active");
    expect(source).toContain("bulk-frequency");
  });

  it("uses i18n for all page copy, not hardcoded German", () => {
    expect(source).toMatch(/\$t\(|t\(/);
  });

  it("fetches available groups for the group filter", () => {
    expect(source).toContain("/tracked-keyword-groups");
  });

  it("surfaces the ranking URL and a cannibalization signal per keyword", () => {
    expect(source).toContain("cell-rankingUrl");
    expect(source).toContain("cannibalizationUrls");
  });

  it("is a listing, not a settings form — no in-cell editors", () => {
    // Scoped to cell slots on purpose: the toolbar keeps two filter <select>s,
    // which are not in-cell editing.
    expect(source).not.toContain("cell-targetPage");
    expect(source).not.toContain("cell-group");
    expect(source).not.toContain("cell-frequency");
    expect(source).not.toContain("cell-actions");
    expect(source).not.toContain("setFrequency");
    expect(source).not.toContain("setTargetPage");
    expect(source).not.toContain("inactiveSectionTitle");
  });

  it("makes rows clickable through to the keyword detail route", () => {
    expect(source).toContain(":row-to=");
    expect(source).toContain("/serp-tracking/rankings/");
  });

  it("shows when each keyword was last measured", () => {
    expect(source).toContain("lastMeasuredAt");
    expect(source).toContain("columns.lastMeasured");
  });

  it("filters by tracking status instead of a separate dimmed inactive list", () => {
    expect(source).toContain("statusFilter");
    expect(source).toContain("statusFilterActive");
    expect(source).toContain("statusFilterPaused");
    expect(source).toContain("statusFilterAll");
  });

  it("offers a group filter even though group is not a column", () => {
    expect(source).toContain("groupFilter");
  });

  it("prunes the selection when a filter hides rows, rather than clearing it wholesale", () => {
    expect(source).toContain("watch(visibleKeywords");
    // Pinned to the actual filter expression, not just "watch" existing: a
    // regression that replaced pruning with `selectedIds.value = []` on every
    // visibleKeywords change would still contain "watch(visibleKeywords" but
    // would fail this line, since it would drop the still-visible ids too.
    expect(source).toContain("selectedIds.value.filter((id) => visible.has(id))");
  });

  it("labels select-all with its own key, not the status filter's 'Alle' two controls away", () => {
    expect(source).toContain("serp.keywordsPage.selectAllVisible");
  });

  it("surfaces bulk write failures instead of swallowing a rejected fetch", () => {
    // A rejected $fetch used to skip both the selection clear and refresh(),
    // leaving the bar up and the table unchanged with nothing shown to the
    // user. bulkPost must catch and surface that, same pattern as the groups
    // table's errorMessage/role="alert".
    const bulkPostBody = source.slice(
      source.indexOf("async function bulkPost"),
      source.indexOf("const onBulkGroup"),
    );
    expect(bulkPostBody).toContain("try {");
    expect(bulkPostBody).toContain("} catch {");
    expect(bulkPostBody).toContain('bulkStatus.value = { kind: "error" }');
    expect(source).toContain("bulkStatus?.kind === 'error' ? 'alert' : 'status'");
  });

  it("distinguishes a successful no-op (updated: 0) from a thrown error", () => {
    expect(source).toContain("result.updated === 0");
    expect(source).toContain('kind: "none-updated"');
  });

  it("surfaces when a bulk group-removal reverts via a matching rule instead of clearing silently", () => {
    expect(source).toContain('body.groupId === null');
    expect(source).toContain('kind: "group-rule-matched"');
  });
});
