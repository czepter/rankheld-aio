import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const repoRoot = resolve(import.meta.dirname, "../../../..");

function readApiFile(path: string) {
  return readFileSync(resolve(repoRoot, path), "utf8");
}

// The endpoints these tests used to grep directly (overview.get.ts,
// queries.get.ts, queries/[query].get.ts, pages.get.ts,
// performance/daily-details.get.ts) were reduced to thin session/
// serialization adapters by the sub-project 2 service-layer refactor. The
// aggregation logic — including the SQL-side GROUP BY these tests protect —
// moved into server/services/performance/*.ts, with the actual queries now
// issued from server/repositories/*.repo.ts. See
// server/api/projects-index-freshness.test.ts for the same pattern in
// sub-project 1. The invariants below still hold; they're just proven one or
// two layers down now.
describe("project performance API query shape", () => {
  it("aggregates the query list in SQL instead of loading raw daily query rows", () => {
    const repoSource = readApiFile(
      "server/repositories/gsc-daily-query.repo.ts",
    );
    const serviceSource = readApiFile(
      "server/services/performance/queries-list.ts",
    );

    expect(repoSource).toContain(".groupBy(sql`${gscDailyQuery.query}`)");
    expect(repoSource).toContain(
      ".groupBy(sql`${gscDailyQueryCountry.query}`)",
    );
    expect(repoSource).toContain("limit = 500,");
    expect(repoSource).toContain(".limit(limit)");
    // The service aggregates by calling the repository above rather than
    // touching the database itself, so it can't reintroduce a raw
    // load-then-aggregate-in-JS pattern even by accident.
    expect(serviceSource).not.toContain('from "#server/db"');
    expect(serviceSource).not.toContain("db.select(");
  });

  it("aggregates overview top query and page cards in SQL with top-N limits", () => {
    const queryRepoSource = readApiFile(
      "server/repositories/gsc-daily-query.repo.ts",
    );
    const pageRepoSource = readApiFile(
      "server/repositories/gsc-daily-page.repo.ts",
    );
    const overviewServiceSource = readApiFile(
      "server/services/performance/overview.ts",
    );

    expect(queryRepoSource).toContain(".groupBy(sql`${gscDailyQuery.query}`)");
    expect(queryRepoSource).toContain(".limit(10)");
    expect(pageRepoSource).toContain(".groupBy(sql`${gscDailyPage.pageUrl}`)");
    // aggregatedPagesByDateRange's LIMIT is dynamic (shared with the
    // uncapped pages.get.ts caller); the overview service is what pins it to
    // the top-10 cards.
    expect(overviewServiceSource).toContain(
      "gscDailyPageRepo.aggregatedPagesByDateRange(",
    );
    expect(overviewServiceSource).toContain("10,\n  )) as TopPage[];");
    expect(overviewServiceSource).not.toContain('from "#server/db"');
    expect(overviewServiceSource).not.toContain("db.select(");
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
    const queryRepoSource = readApiFile(
      "server/repositories/gsc-daily-query.repo.ts",
    );
    const pageRepoSource = readApiFile(
      "server/repositories/gsc-daily-page.repo.ts",
    );
    const reachServiceSource = readApiFile(
      "server/services/performance/overview-reach.ts",
    );

    expect(queryRepoSource).toContain("bestPosition: sql`MIN(");
    expect(queryRepoSource).toContain('"ranking_keyword_reach_rows"');
    expect(pageRepoSource).toContain("bestPosition: sql`MIN(");
    expect(pageRepoSource).toContain('"ranking_page_reach_rows"');
    // Concurrency-bounding the eight reach aggregations moved with them —
    // see overview-reach.ts's fetchReachTotals.
    expect(reachServiceSource).toContain("REACH_QUERY_CONCURRENCY");
  });

  it("returns target status from query list and keyword detail APIs", () => {
    const listServiceSource = readApiFile(
      "server/services/performance/queries-list.ts",
    );
    const queryRepoSource = readApiFile(
      "server/repositories/gsc-daily-query.repo.ts",
    );
    const detailServiceSource = readApiFile(
      "server/services/performance/query-detail.ts",
    );
    const composableSource = readApiFile("app/composables/useProjectData.ts");

    expect(listServiceSource).toContain("targetStatus");
    expect(listServiceSource).toContain("computeKeywordTargetStatus");
    // Ranking-page attribution for the query list is driven by
    // gsc_daily_query_page (via aggregatedQueryPagesByQueries).
    expect(listServiceSource).toContain("aggregatedQueryPagesByQueries");
    expect(queryRepoSource).toContain("gscDailyQueryPage");
    expect(detailServiceSource).toContain("targetStatus");
    expect(detailServiceSource).toContain("computeKeywordTargetStatus");
    expect(composableSource).toContain("targetStatus: KeywordTargetStatus");
  });

  it("resolves query list ranking page IDs by URL when page IDs are missing", () => {
    const source = readApiFile("server/services/performance/queries-list.ts");

    expect(source).toContain("projectPageByUrl");
    expect(source).toContain("pageById ?? projectPageByUrl.get(row.pageUrl)");
    expect(source).toContain("id: page?.cuid ?? null");
  });

  it("supports all known project pages for target page pickers", () => {
    const adapterSource = readApiFile(
      "server/api/projects/[cuid]/pages.get.ts",
    );
    const serviceSource = readApiFile(
      "server/services/performance/pages-list.ts",
    );

    expect(adapterSource).toContain('query.mode === "all"');
    expect(serviceSource).toContain(
      "canonicalProjectPageIdentities(pageIdentities)",
    );
    expect(serviceSource).toContain("id: page.cuid");
    expect(serviceSource).toContain("clicks: 0");
    expect(serviceSource).toContain("impressions: 0");
    expect(serviceSource).toContain("ctr: 0");
    expect(serviceSource).toContain("position: null");
    expect(serviceSource).toContain("change: 0");
    expect(serviceSource).toContain(
      "summarizeProjectPages([], pageIdentities)",
    );
  });

  it("exposes a daily details endpoint backed by query-page driver rows", () => {
    const serviceSource = readApiFile(
      "server/services/performance/daily-details.ts",
    );
    const queryRepoSource = readApiFile(
      "server/repositories/gsc-daily-query.repo.ts",
    );

    expect(serviceSource).toContain("aggregateProjectDailyPerformanceDetails");
    expect(queryRepoSource).toContain("gscDailyQueryPage");
    expect(serviceSource).toContain("unassignedKeywordDaily");
    expect(serviceSource).toContain("date: selectedDate");
    expect(serviceSource).toContain("baselineStartDate");
  });
});
