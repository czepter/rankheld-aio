import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const repoRoot = resolve(import.meta.dirname, "../..");

function readAppFile(path: string) {
  return readFileSync(resolve(repoRoot, path), "utf8");
}

describe("keyword target page UI contract", () => {
  it("renders target status in the query list", () => {
    const source = readAppFile(
      "app/pages/project/[project]/search-console/queries.vue",
    );

    expect(source).toContain("targetStatusLabel");
    expect(source).toContain('{ key: "targetStatus", label: "Zielstatus"');
  });

  it("provides target-page editing in keyword detail", () => {
    const source = readAppFile(
      "app/pages/project/[project]/search-console/keywords/[query].vue",
    );

    expect(source).toContain("Zielseite festlegen");
    expect(source).toContain("canEditTargetPage");
    expect(source).toContain("targetPageSearch");
    expect(source).toContain("saveTargetPage");
    expect(source).toContain("removeTargetPage");
    expect(source).toContain("targetStatusSummary");
    expect(source).toContain("mode=all");
    expect(source).toContain("Als Zielseite setzen");
    expect(source).toContain("Zielseite entfernen");
  });

  it("shows target page picker titles above shortened URLs", () => {
    const source = readAppFile(
      "app/pages/project/[project]/search-console/keywords/[query].vue",
    );

    expect(source).toContain("targetPageDisplayRows");
    expect(source).toContain("displayProjectRelativeUrl");
    expect(source).toContain('v-for="page in targetPageDisplayRows"');
    expect(source.indexOf("{{ page.displayTitle }}")).toBeGreaterThan(-1);
    expect(source.indexOf("{{ page.displayUrl }}")).toBeGreaterThan(-1);
    expect(source.indexOf("{{ page.displayTitle }}")).toBeLessThan(
      source.indexOf("{{ page.displayUrl }}"),
    );
  });

  it("renders ranking page target actions instead of row status text", () => {
    const source = readAppFile(
      "app/pages/project/[project]/search-console/keywords/[query].vue",
    );

    expect(source).toContain("lucide:ellipsis");
    expect(source).toContain("isTargetRankingRow(pageRow)");
    expect(source).toContain("Zielseite</span");
    expect(source).toContain("removeTargetPage");
    expect(source).not.toContain('{ key: "status", label: "Status"');
    expect(source).not.toContain('"Aktiv · Zielseite"');
    expect(source).not.toContain(':columns="pageColumns"');
  });

  it("makes keyword detail metric cards drive the trend chart selection", () => {
    const source = readAppFile(
      "app/pages/project/[project]/search-console/keywords/[query].vue",
    );

    expect(source).toContain("selectedQueryDetailMetrics");
    expect(source).toContain(':selected-metrics="selectedQueryDetailMetrics"');
    expect(source).toContain(
      ':selected="isQueryDetailMetricSelected(card.key)"',
    );
    expect(source).toContain(
      '@toggle="toggleSelectedQueryDetailMetric(card.key)"',
    );
    expect(source).toContain("selectable");
  });

  it("invalidates query-list data after saving a target page", () => {
    const source = readAppFile(
      "app/pages/project/[project]/search-console/keywords/[query].vue",
    );

    expect(source).toContain("refreshNuxtData");
    expect(source).toContain("project-data:${projectId}:queries");
    expect(source).toContain("queryListFilterQuery");
    expect(source).toContain("country: performanceFilters.value.country");
    expect(source).toContain("startDate: performanceFilters.value.startDate");
    expect(source).toContain("endDate: performanceFilters.value.endDate");
    expect(source).toContain("compare: performanceFilters.value.compare");
    expect(source).toContain("queryListDataKey");
    expect(source).toContain("refreshNuxtData(queryListDataKey.value)");
  });

  it("keeps target-page status summary copy in the shared helper", () => {
    const source = readAppFile("app/utils/project-keyword-target-pages.ts");

    expect(source).toContain("Zielseite ist beste rankende Seite");
    expect(source).toContain("Zielseite rankt aktuell nicht");
  });
});
