import { describe, expect, it, vi } from "vitest";

import * as repo from "#server/repositories/gsc-daily-query.repo";
import {
  makeDailyQuery,
  makeDailyQueryCountry,
  makeDailyQueryPage,
  makeGscProperty,
  makePage,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

describeIntegration("gsc-daily-query.repo", () => {
  it("aggregatedQueriesByDateRange excludes rows outside the date bound", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const property = await makeGscProperty({
        projectId: project.id,
        userId: user.id,
      });

      await makeDailyQuery({
        propertyId: property.id,
        date: "2026-07-10",
        query: "in-range",
        clicks: 5,
        impressions: 10,
      });
      await makeDailyQuery({
        propertyId: property.id,
        date: "2026-06-01",
        query: "out-of-range",
        clicks: 99,
        impressions: 99,
      });

      const rows = await repo.aggregatedQueriesByDateRange(
        [property.id],
        "2026-07-01",
        "2026-07-15",
        "all",
        "2026-07-08",
        "2026-07-01",
      );

      expect(rows.map((r) => r.query)).toEqual(["in-range"]);
    });
  });

  it("aggregatedQueriesByDateRange excludes another project's rows", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const projectA = await makeProject({ userId: user.id, cuid: "proj-a" });
      const projectB = await makeProject({ userId: user.id, cuid: "proj-b" });
      const propertyA = await makeGscProperty({
        projectId: projectA.id,
        userId: user.id,
      });
      const propertyB = await makeGscProperty({
        projectId: projectB.id,
        userId: user.id,
      });

      await makeDailyQuery({
        propertyId: propertyA.id,
        date: "2026-07-10",
        query: "mine",
        clicks: 5,
        impressions: 10,
      });
      await makeDailyQuery({
        propertyId: propertyB.id,
        date: "2026-07-10",
        query: "not-mine",
        clicks: 5,
        impressions: 10,
      });

      const rows = await repo.aggregatedQueriesByDateRange(
        [propertyA.id],
        "2026-07-01",
        "2026-07-15",
        "all",
        "2026-07-08",
        "2026-07-01",
      );

      expect(rows.map((r) => r.query)).toEqual(["mine"]);
    });
  });

  it("aggregatedQueriesByDateRange routes through gsc_daily_query_country for a specific country", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const property = await makeGscProperty({
        projectId: project.id,
        userId: user.id,
      });

      await makeDailyQueryCountry({
        propertyId: property.id,
        date: "2026-07-10",
        query: "usa-query",
        country: "usa",
        clicks: 3,
        impressions: 6,
      });
      await makeDailyQuery({
        propertyId: property.id,
        date: "2026-07-10",
        query: "all-country-query",
        clicks: 100,
        impressions: 100,
      });

      const rows = await repo.aggregatedQueriesByDateRange(
        [property.id],
        "2026-07-01",
        "2026-07-15",
        "usa",
        "2026-07-08",
        "2026-07-01",
      );

      expect(rows.map((r) => r.query)).toEqual(["usa-query"]);
    });
  });

  it("aggregatedQueriesByDateRange returns empty for empty propertyIds without querying", async () => {
    await withCleanDb(async () => {
      const spy = vi.spyOn(console, "error");
      const rows = await repo.aggregatedQueriesByDateRange(
        [],
        "2026-07-01",
        "2026-07-15",
        "all",
        "2026-07-08",
        "2026-07-01",
      );
      expect(rows).toEqual([]);
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    });
  });

  it("aggregatedQueryPagesByQueries returns empty without querying when queryTexts is empty", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const property = await makeGscProperty({
        projectId: project.id,
        userId: user.id,
      });

      const rows = await repo.aggregatedQueryPagesByQueries(
        [property.id],
        "2026-07-01",
        "2026-07-15",
        [],
      );

      expect(rows).toEqual([]);
    });
  });

  it("aggregatedQueryPagesByQueries aggregates per (query, page) within the date bound", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const property = await makeGscProperty({
        projectId: project.id,
        userId: user.id,
      });

      await makeDailyQueryPage({
        propertyId: property.id,
        date: "2026-07-10",
        query: "widgets",
        pageUrl: "https://example.com/widgets",
        clicks: 4,
        impressions: 8,
      });
      await makeDailyQueryPage({
        propertyId: property.id,
        date: "2026-06-01",
        query: "widgets",
        pageUrl: "https://example.com/widgets",
        clicks: 999,
        impressions: 999,
      });

      const rows = await repo.aggregatedQueryPagesByQueries(
        [property.id],
        "2026-07-01",
        "2026-07-15",
        ["widgets"],
      );

      expect(rows).toHaveLength(1);
      expect(rows[0]!.pageUrl).toBe("https://example.com/widgets");
      expect(Number(rows[0]!.clicks)).toBe(4);
    });
  });

  it("queryDetailTrendRows excludes rows outside the date bound", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const property = await makeGscProperty({
        projectId: project.id,
        userId: user.id,
      });

      await makeDailyQuery({
        propertyId: property.id,
        date: "2026-07-10",
        query: "widgets",
        clicks: 1,
      });
      await makeDailyQuery({
        propertyId: property.id,
        date: "2026-01-01",
        query: "widgets",
        clicks: 999,
      });

      const rows = await repo.queryDetailTrendRows(
        [property.id],
        "2026-07-01",
        "2026-07-15",
        "widgets",
        "all",
      );

      expect(rows).toHaveLength(1);
      expect(rows[0]!.date).toBe("2026-07-10");
    });
  });

  it("queryDetailHistoricalPageRows uses a half-open range excluding the boundary date", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const property = await makeGscProperty({
        projectId: project.id,
        userId: user.id,
      });

      await makeDailyQueryPage({
        propertyId: property.id,
        date: "2026-06-29",
        query: "widgets",
        pageUrl: "https://example.com/a",
      });
      await makeDailyQueryPage({
        propertyId: property.id,
        date: "2026-07-01",
        query: "widgets",
        pageUrl: "https://example.com/b",
      });

      const rows = await repo.queryDetailHistoricalPageRows(
        [property.id],
        "2026-04-01",
        "2026-07-01",
        "widgets",
      );

      expect(rows.map((r) => r.pageUrl)).toEqual(["https://example.com/a"]);
    });
  });

  it("queryPageRowsByPages returns empty without querying when both pageIds and pageUrls are empty", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const property = await makeGscProperty({
        projectId: project.id,
        userId: user.id,
      });

      const rows = await repo.queryPageRowsByPages(
        [property.id],
        "2026-07-01",
        "2026-07-15",
        [],
        [],
      );

      expect(rows).toEqual([]);
    });
  });

  it("rankingKeywordDailyCounts buckets by position threshold within the date bound", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const property = await makeGscProperty({
        projectId: project.id,
        userId: user.id,
      });

      await makeDailyQuery({
        propertyId: property.id,
        date: "2026-07-10",
        query: "top-query",
        position: 1,
      });
      await makeDailyQuery({
        propertyId: property.id,
        date: "2026-07-10",
        query: "low-query",
        position: 50,
      });
      await makeDailyQuery({
        propertyId: property.id,
        date: "2026-05-01",
        query: "old-query",
        position: 1,
      });

      const rows = await repo.rankingKeywordDailyCounts(
        [property.id],
        "2026-07-01",
        "2026-07-15",
        "all",
      );

      expect(rows).toHaveLength(1);
      expect(Number(rows[0]!.top1)).toBe(1);
      expect(Number(rows[0]!.top10)).toBe(1);
    });
  });

  it("keywordReachCounts counts each query once by its best position in the window", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const property = await makeGscProperty({
        projectId: project.id,
        userId: user.id,
      });

      await makeDailyQuery({
        propertyId: property.id,
        date: "2026-07-05",
        query: "widgets",
        position: 20,
      });
      await makeDailyQuery({
        propertyId: property.id,
        date: "2026-07-06",
        query: "widgets",
        position: 2,
      });
      await makeDailyQuery({
        propertyId: property.id,
        date: "2026-01-01",
        query: "widgets",
        position: 1,
      });

      const row = await repo.keywordReachCounts(
        [property.id],
        "2026-07-01",
        "2026-07-15",
        "all",
      );

      expect(Number(row?.top3)).toBe(1);
      expect(Number(row?.top1)).toBe(0);

      // The total also counts a query that never reached the top ten.
      await makeDailyQuery({
        propertyId: property.id,
        date: "2026-07-07",
        query: "far away",
        position: 40,
      });
      const withFar = await repo.keywordReachCounts(
        [property.id],
        "2026-07-01",
        "2026-07-15",
        "all",
      );
      expect(Number(withFar?.total)).toBe(2);
      expect(Number(withFar?.top10)).toBe(1);
    });
  });

  it("topQueriesByDateRange returns raw recent/previous weighted totals, not divided", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const property = await makeGscProperty({
        projectId: project.id,
        userId: user.id,
      });

      await makeDailyQuery({
        propertyId: property.id,
        date: "2026-07-14",
        query: "widgets",
        clicks: 10,
        impressions: 10,
        position: 2,
      });

      const rows = await repo.topQueriesByDateRange(
        [property.id],
        "2026-07-01",
        "2026-07-15",
        "all",
        "2026-07-08",
        "2026-07-01",
      );

      expect(rows).toHaveLength(1);
      expect(Number(rows[0]!.recentWeightedPositionTotal)).toBe(20);
      expect(Number(rows[0]!.recentWeightTotal)).toBe(10);
    });
  });

  describe("linkPageIdBatch", () => {
    it("links each url to its own pageId in a single batched UPDATE", async () => {
      await withCleanDb(async () => {
        const user = await makeUser();
        const project = await makeProject({ userId: user.id });
        const property = await makeGscProperty({
          projectId: project.id,
          userId: user.id,
        });

        await makeDailyQueryPage({
          propertyId: property.id,
          date: "2026-07-10",
          query: "shoes",
          pageUrl: "https://example.com/a",
        });
        await makeDailyQueryPage({
          propertyId: property.id,
          date: "2026-07-10",
          query: "boots",
          pageUrl: "https://example.com/b",
        });

        const pageA = await makePage({
          projectId: project.id,
          url: "https://example.com/a",
        });
        const pageB = await makePage({
          projectId: project.id,
          url: "https://example.com/b",
        });

        // Takes an explicit date window now (see LinkWindow in
        // gsc-daily-page.repo): the backfill walks history in windows instead
        // of one unbounded scan. This one covers the 2026-07-10 fixture rows.
        await repo.linkPageIdBatch(
          property.id,
          new Map([
            ["https://example.com/a", pageA.id],
            ["https://example.com/b", pageB.id],
          ]),
          { startDate: "2026-07-01", endDate: "2026-07-31" },
        );

        const rows = await repo.aggregatedQueryPagesByQueries(
          [property.id],
          "2026-07-01",
          "2026-07-15",
          ["shoes", "boots"],
        );
        const pageIdByQuery = Object.fromEntries(
          rows.map((r) => [r.query, Number(r.pageId)]),
        );
        expect(pageIdByQuery["shoes"]).toBe(pageA.id);
        expect(pageIdByQuery["boots"]).toBe(pageB.id);
      });
    });

    it("no-ops without querying when the map is empty", async () => {
      await withCleanDb(async () => {
        await expect(
          repo.linkPageIdBatch(1, new Map()),
        ).resolves.toBeUndefined();
      });
    });
  });
});
