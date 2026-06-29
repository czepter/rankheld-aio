import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const repoRoot = resolve(import.meta.dirname, "../../../..");

function readApiFile(path: string) {
  return readFileSync(resolve(repoRoot, path), "utf8");
}

describe("project performance API query shape", () => {
  it("aggregates the query list in SQL instead of loading raw daily query rows", () => {
    const source = readApiFile("server/api/projects/[cuid]/queries.get.ts");

    expect(source).toContain(".groupBy(sql`${gscDailyQuery.query}`)");
    expect(source).toContain(".groupBy(sql`${gscDailyQueryCountry.query}`)");
    expect(source).toContain(".limit(500)");
    expect(source).not.toContain(".select()\n          .from(gscDailyQuery)");
    expect(source).not.toContain(
      ".select()\n          .from(gscDailyQueryCountry)",
    );
  });

  it("aggregates overview top query and page cards in SQL with top-N limits", () => {
    const source = readApiFile("server/api/projects/[cuid]/overview.get.ts");

    expect(source).toContain(".groupBy(sql`${gscDailyQuery.query}`)");
    expect(source).toContain(".groupBy(sql`${gscDailyPage.pageUrl}`)");
    expect(source).toContain(".limit(10)");
    expect(source).not.toContain(".select()\n          .from(gscDailyQuery)");
    expect(source).not.toContain(".select()\n          .from(gscDailyPage)");
  });

  it("does not refresh keyword query identities from read API request paths", () => {
    const apiFiles = [
      "server/api/projects/[cuid]/overview.get.ts",
      "server/api/projects/[cuid]/queries.get.ts",
      "server/api/projects/[cuid]/queries/[query].get.ts",
      "server/api/projects/[cuid]/pages/[slug].get.ts",
    ];

    for (const apiFile of apiFiles) {
      expect(readApiFile(apiFile)).not.toContain(
        "refreshProjectKeywordQueriesFromGsc",
      );
    }
  });

  it("uses best-position subqueries for overview ranking reach totals", () => {
    const source = readApiFile("server/api/projects/[cuid]/overview.get.ts");

    expect(source).toContain("bestPosition: sql`MIN(");
    expect(source).toContain("rankingKeywordReachRows");
    expect(source).toContain("rankingPageReachRows");
  });

  it("returns target status from query list and keyword detail APIs", () => {
    const listSource = readApiFile("server/api/projects/[cuid]/queries.get.ts");
    const detailSource = readApiFile(
      "server/api/projects/[cuid]/queries/[query].get.ts",
    );
    const composableSource = readApiFile("app/composables/useProjectData.ts");

    expect(listSource).toContain("targetStatus");
    expect(listSource).toContain("computeKeywordTargetStatus");
    expect(listSource).toContain("gscDailyQueryPage");
    expect(detailSource).toContain("targetStatus");
    expect(detailSource).toContain("computeKeywordTargetStatus");
    expect(composableSource).toContain("targetStatus: KeywordTargetStatus");
  });

  it("resolves query list ranking page IDs by URL when page IDs are missing", () => {
    const source = readApiFile("server/api/projects/[cuid]/queries.get.ts");

    expect(source).toContain("projectPageByUrl");
    expect(source).toContain("pageById ?? projectPageByUrl.get(row.pageUrl)");
    expect(source).toContain("id: page?.cuid ?? null");
  });

  it("supports all known project pages for target page pickers", () => {
    const source = readApiFile("server/api/projects/[cuid]/pages.get.ts");

    expect(source).toContain('getQuery(event).mode === "all"');
    expect(source).toContain("canonicalProjectPageIdentities(pageIdentities)");
    expect(source).toContain("id: page.cuid");
    expect(source).toContain("clicks: 0");
    expect(source).toContain("impressions: 0");
    expect(source).toContain("ctr: 0");
    expect(source).toContain("position: null");
    expect(source).toContain("change: 0");
    expect(source).toContain("summarizeProjectPages([], pageIdentities)");
  });

  it("exposes a daily details endpoint backed by query-page driver rows", () => {
    const source = readApiFile(
      "server/api/projects/[cuid]/performance/daily-details.get.ts",
    );

    expect(source).toContain("aggregateProjectDailyPerformanceDetails");
    expect(source).toContain("gscDailyQueryPage");
    expect(source).toContain("unassignedKeywordDaily");
    expect(source).toContain("date: selectedDate");
    expect(source).toContain("baselineStartDate");
  });
});
