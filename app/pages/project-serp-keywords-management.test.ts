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

  it("renders the ranking page title alongside its path", () => {
    expect(source).toContain("AppRankingPageCell");
    expect(source).toContain("rankingTitle");
    expect(source).toContain("cannibalizationUrls");
  });

  it("joins the ranking URL to the project page so the cell links inward", () => {
    // Without the CUID join the cell can only offer the off-site URL.
    expect(source).toContain("projectPagePath");
    expect(source).toContain("k.rankingPage");
    expect(source).toContain("rankingPageTo");
  });

  it("distinguishes not-listed from not-measured in the rank column", () => {
    expect(source).toContain("AppKeywordRankCell");
    expect(source).toContain(":pending=");
  });

  it("shows the leading tracked competitor per keyword", () => {
    expect(source).toContain("AppKeywordCompetitorCell");
    expect(source).toContain("competitors");
  });

  it("only renders the competitor column when the project has tracked competitors", () => {
    expect(source).toContain("hasCompetitors");
    expect(source).toContain('key: "competitor"');
    // Pinned to the actual gating: the competitor column entry must sit
    // behind the hasCompetitors.value conditional spread, not always render.
    expect(source).toContain("...(hasCompetitors.value");
  });

  it("drops the four columns that carry the same value on every row", () => {
    expect(source).not.toContain('key: "device"');
    expect(source).not.toContain('key: "frequency"');
    expect(source).not.toContain('key: "status"');
    expect(source).not.toContain('key: "lastMeasured"');
  });

  it("hides the delta column until a second measurement exists", () => {
    // change needs two measured days; until then the column can only render
    // dashes. Evaluated across all loaded keywords, not the filtered subset,
    // so filtering does not reflow every column width.
    expect(source).toContain("hasAnyChange");
    expect(source).toContain("data.value.keywords.some");
  });

  it("defaults to rank ascending with volume descending as the tiebreak", () => {
    // Hyphenated to match the sibling props on the same tag (sort-value-for,
    // row-sorts-last, row-href) and vue/attribute-hyphenation.
    expect(source).toContain("initial-sort");
    expect(source).toContain("columnKey:");
    expect(source).toContain("position");
    expect(source).toContain("byVolumeDesc");
  });

  it("keeps never-measured keywords out of the ranking entirely", () => {
    expect(source).toContain("row-sorts-last");
  });

  it("sorts the rank column on a numeric key, not on its label", () => {
    expect(source).toContain("sort-value-for");
    expect(source).toContain("UNRANKED_SORT_VALUE");
  });

  it("navigates via a real anchor instead of a row click handler", () => {
    expect(source).toContain("row-href");
    expect(source).not.toContain(":row-to");
  });

  it("marks mobile keywords so device duplicates stay distinguishable", () => {
    // serp_keywords is unique on (keyword, location, language, device), so the
    // same keyword can appear twice in one project.
    expect(source).toContain("row.device ===");
    expect(source).toContain("mobile");
  });

  it("badges paused keywords only when the status filter can show them", () => {
    expect(source).toContain("showsPausedBadge");
  });

  it("confirms a bulk measure-mode write by switching to that filter", () => {
    expect(source).toContain("bulk-measure-mode");
    expect(source).toContain("measureModeFilter.value = measureMode");
  });

  it("confirms a bulk frequency write by switching to that frequency filter", () => {
    expect(source).toContain("frequencyFilter.value = fetchFrequency");
  });

  it("uses the rebuilt filter bar", () => {
    expect(source).toContain("AppKeywordFilterBar");
    expect(source).not.toContain("AppPrototypeToolbar");
  });

  it("passes the latest measurement timestamp to the filter bar", () => {
    expect(source).toContain(':last-measured-at="latestMeasuredAt"');
  });

  it("explains the absent delta column instead of hiding it silently", () => {
    expect(source).toContain("deltaColumn.pendingSecondMeasurement");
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
    expect(source).toContain("row-href");
    expect(source).toContain("/serp-tracking/rankings/");
  });

  it("filters by tracking status instead of a separate dimmed inactive list", () => {
    // The status option labels themselves now live in AppKeywordFilterBar
    // (see KeywordFilterBar.test.ts) — this page only needs to wire the ref
    // through as the filter bar's v-model.
    expect(source).toContain("statusFilter");
    expect(source).toContain("v-model:status");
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
    expect(source).toContain(
      "selectedIds.value.filter((id) => visible.has(id))",
    );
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
    expect(source).toContain(
      "bulkStatus?.kind === 'error' ? 'alert' : 'status'",
    );
  });

  it("distinguishes a successful no-op (updated: 0) from a thrown error", () => {
    expect(source).toContain("result.updated === 0");
    expect(source).toContain('kind: "none-updated"');
  });

  it("surfaces when a bulk group-removal reverts via a matching rule instead of clearing silently", () => {
    expect(source).toContain("body.groupId === null");
    expect(source).toContain('kind: "group-rule-matched"');
  });
});
