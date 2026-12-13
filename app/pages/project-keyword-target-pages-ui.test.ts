import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import de from "../../i18n/locales/de";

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
    expect(source).toContain(
      '{ key: "targetStatus", label: t("exports.columns.targetStatus")',
    );
  });

  const rankingPages = () =>
    readAppFile("app/components/app/KeywordDetailRankingPages.vue");
  const targetDialog = () =>
    readAppFile("app/components/app/KeywordDetailTargetDialog.vue");

  it("provides target-page editing in keyword detail", () => {
    const source = rankingPages();

    expect(source).toContain("canEditTargetPage");
    expect(source).toContain("saveTargetPage");
    expect(source).toContain("removeTargetPage");
    expect(source).toContain("targetStatusSummary");
    expect(source).toContain("detail.keyword.target.set");
    expect(source).toContain("detail.keyword.target.setFromRow");
    expect(source).toContain("detail.keyword.target.remove");
    expect(source).toContain('role="alert"');
    expect(targetDialog()).toContain("search");
    expect(targetDialog()).toContain("mode=all");
    expect(de.detail.keyword.target.set).toBe("Zielseite festlegen");
    expect(de.detail.keyword.target.setFromRow).toBe("Als Zielseite setzen");
    expect(de.detail.keyword.target.remove).toBe("Zielseite entfernen");
  });

  it("shows target page picker titles above shortened URLs", () => {
    const source = targetDialog();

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
    const source = rankingPages();

    expect(source).toContain("lucide:ellipsis");
    expect(source).toContain("isTargetRankingRow(row)");
    expect(source).toContain('t("detail.keyword.pages.target")');
    expect(source).toContain("removeTargetPage");
    expect(source).not.toContain('{ key: "status", label: "Status"');
    expect(source).not.toContain('"Aktiv · Zielseite"');
  });

  it("invalidates query-list data after saving a target page", () => {
    const view = readAppFile("app/components/app/KeywordDetailView.vue");

    expect(view).toContain("project-data:${projectId}:queries");
    expect(view).toContain("queryListFilterQuery");
    expect(view).toContain("country: filters.value.country");
    expect(view).toContain("startDate: filters.value.startDate");
    expect(view).toContain("endDate: filters.value.endDate");
    expect(view).toContain("compare: filters.value.compare");
    expect(view).toContain(':query-list-data-key="queryListDataKey"');
    expect(rankingPages()).toContain("refreshNuxtData(props.queryListDataKey)");
  });

  it("opens the query route in the shared keyword view", () => {
    const source = readAppFile(
      "app/pages/project/[project]/search-console/keywords/[query].vue",
    );

    expect(source).toContain("<AppKeywordDetailView");
    expect(source).toContain('source="gsc"');
  });

  it("keeps target-page status summary copy in the shared helper", () => {
    const source = readAppFile("app/utils/project-keyword-target-pages.ts");

    expect(source).toContain('t("detail.targetSummary.ok")');
    expect(source).toContain('t("detail.targetSummary.notRanking")');
    expect(de.detail.targetSummary.ok).toBe(
      "Zielseite ist beste rankende Seite",
    );
    expect(de.detail.targetSummary.notRanking).toBe(
      "Zielseite rankt aktuell nicht",
    );
  });
});

describe("the target page column of the query list", () => {
  const source = readFileSync(
    "app/pages/project/[project]/search-console/queries.vue",
    "utf8",
  );

  /* Cut off, the full address would show the domain only. The geometry itself
     was checked in a browser at 1440 px. */
  it("shows the path and keeps the whole address in the tooltip", () => {
    expect(source).toContain(
      "displayProjectRelativeUrl(q.targetPage.url, projectDomain.value)",
    );
    expect(source).toMatch(
      /#cell-targetPage="\{ row \}"[\s\S]*?class="rh-clip \[--rh-clip-max:11rem\]"\s+:title="String\(row\.targetPageUrl\)"/,
    );
  });

  it("narrows the cut-off columns of this table only", () => {
    expect(source).toContain('class="mt-3.5 [--rh-clip-max:16rem]"');
    expect(readFileSync("app/assets/css/tailwind.css", "utf8")).toContain(
      "max-width: var(--rh-clip-max, 22rem);",
    );
  });
});
