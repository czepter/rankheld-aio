import { describe, expect, it } from "vitest";

import * as repo from "#server/repositories/gsc-daily-page.repo";
import {
  makeDailyPage,
  makeDailyPageCountry,
  makeGscProperty,
  makePage,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

describeIntegration("gsc-daily-page.repo", () => {
  it("aggregatedPagesByDateRange excludes rows outside the date bound", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const property = await makeGscProperty({
        projectId: project.id,
        userId: user.id,
      });

      await makeDailyPage({
        propertyId: property.id,
        date: "2026-07-10",
        pageUrl: "https://example.com/in-range",
        clicks: 5,
        impressions: 10,
      });
      await makeDailyPage({
        propertyId: property.id,
        date: "2026-06-01",
        pageUrl: "https://example.com/out-of-range",
        clicks: 99,
        impressions: 99,
      });

      const rows = await repo.aggregatedPagesByDateRange(
        [property.id],
        "2026-07-01",
        "2026-07-15",
        "all",
        "2026-07-08",
        "2026-07-01",
      );

      expect(rows.map((r) => r.pageUrl)).toEqual([
        "https://example.com/in-range",
      ]);
    });
  });

  it("aggregatedPagesByDateRange excludes another project's rows", async () => {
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

      await makeDailyPage({
        propertyId: propertyA.id,
        date: "2026-07-10",
        pageUrl: "https://example.com/mine",
        clicks: 5,
        impressions: 10,
      });
      await makeDailyPage({
        propertyId: propertyB.id,
        date: "2026-07-10",
        pageUrl: "https://example.com/not-mine",
        clicks: 5,
        impressions: 10,
      });

      const rows = await repo.aggregatedPagesByDateRange(
        [propertyA.id],
        "2026-07-01",
        "2026-07-15",
        "all",
        "2026-07-08",
        "2026-07-01",
      );

      expect(rows.map((r) => r.pageUrl)).toEqual(["https://example.com/mine"]);
    });
  });

  it("aggregatedPagesByDateRange returns empty for empty propertyIds without querying", async () => {
    await withCleanDb(async () => {
      const rows = await repo.aggregatedPagesByDateRange(
        [],
        "2026-07-01",
        "2026-07-15",
        "all",
        "2026-07-08",
        "2026-07-01",
      );
      expect(rows).toEqual([]);
    });
  });

  it("aggregatedPagesByDateRange applies limit only when provided", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const property = await makeGscProperty({
        projectId: project.id,
        userId: user.id,
      });

      for (let i = 0; i < 3; i += 1) {
        await makeDailyPage({
          propertyId: property.id,
          date: "2026-07-10",
          pageUrl: `https://example.com/page-${i}`,
          clicks: 10 - i,
          impressions: 10,
        });
      }

      const unlimited = await repo.aggregatedPagesByDateRange(
        [property.id],
        "2026-07-01",
        "2026-07-15",
        "all",
        "2026-07-08",
        "2026-07-01",
      );
      const limited = await repo.aggregatedPagesByDateRange(
        [property.id],
        "2026-07-01",
        "2026-07-15",
        "all",
        "2026-07-08",
        "2026-07-01",
        2,
      );

      expect(unlimited).toHaveLength(3);
      expect(limited).toHaveLength(2);
    });
  });

  it("aggregatedPagesByDateRange routes through gsc_daily_page_country for a specific country", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const property = await makeGscProperty({
        projectId: project.id,
        userId: user.id,
      });

      await makeDailyPageCountry({
        propertyId: property.id,
        date: "2026-07-10",
        pageUrl: "https://example.com/usa",
        country: "usa",
        clicks: 3,
        impressions: 6,
      });
      await makeDailyPage({
        propertyId: property.id,
        date: "2026-07-10",
        pageUrl: "https://example.com/all",
        clicks: 100,
        impressions: 100,
      });

      const rows = await repo.aggregatedPagesByDateRange(
        [property.id],
        "2026-07-01",
        "2026-07-15",
        "usa",
        "2026-07-08",
        "2026-07-01",
      );

      expect(rows.map((r) => r.pageUrl)).toEqual(["https://example.com/usa"]);
    });
  });

  it("pageDetailTrendRows returns empty without querying when both pageIds and pageUrls are empty", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const property = await makeGscProperty({
        projectId: project.id,
        userId: user.id,
      });

      const rows = await repo.pageDetailTrendRows(
        [property.id],
        "2026-07-01",
        "2026-07-15",
        [],
        [],
        "all",
      );

      expect(rows).toEqual([]);
    });
  });

  it("pageDetailTrendRows matches by pageUrl when pageId is null", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const property = await makeGscProperty({
        projectId: project.id,
        userId: user.id,
      });

      await makeDailyPage({
        propertyId: property.id,
        date: "2026-07-10",
        pageUrl: "https://example.com/widgets",
        pageId: null,
        clicks: 3,
      });

      const rows = await repo.pageDetailTrendRows(
        [property.id],
        "2026-07-01",
        "2026-07-15",
        [],
        ["https://example.com/widgets"],
        "all",
      );

      expect(rows).toHaveLength(1);
    });
  });

  it("rankingPageDailyCounts buckets by position threshold within the date bound", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const property = await makeGscProperty({
        projectId: project.id,
        userId: user.id,
      });

      await makeDailyPage({
        propertyId: property.id,
        date: "2026-07-10",
        pageUrl: "https://example.com/top",
        position: 5,
      });
      await makeDailyPage({
        propertyId: property.id,
        date: "2026-07-10",
        pageUrl: "https://example.com/low",
        position: 50,
      });
      await makeDailyPage({
        propertyId: property.id,
        date: "2026-05-01",
        pageUrl: "https://example.com/old",
        position: 1,
      });

      const rows = await repo.rankingPageDailyCounts(
        [property.id],
        "2026-07-01",
        "2026-07-15",
        "all",
      );

      expect(rows).toHaveLength(1);
      expect(Number(rows[0]!.top10)).toBe(1);
    });
  });

  it("pageReachCounts counts each page once by its best position in the window", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const property = await makeGscProperty({
        projectId: project.id,
        userId: user.id,
      });

      await makeDailyPage({
        propertyId: property.id,
        date: "2026-07-05",
        pageUrl: "https://example.com/widgets",
        position: 20,
      });
      await makeDailyPage({
        propertyId: property.id,
        date: "2026-07-06",
        pageUrl: "https://example.com/widgets",
        position: 3,
      });
      await makeDailyPage({
        propertyId: property.id,
        date: "2026-01-01",
        pageUrl: "https://example.com/widgets",
        position: 1,
      });

      const row = await repo.pageReachCounts(
        [property.id],
        "2026-07-01",
        "2026-07-15",
        "all",
      );

      expect(Number(row?.top10)).toBe(1);

      // The total also counts a page that never reached the top ten.
      await makeDailyPage({
        propertyId: property.id,
        date: "2026-07-07",
        pageUrl: "https://example.com/far-away",
        position: 40,
      });
      const withFar = await repo.pageReachCounts(
        [property.id],
        "2026-07-01",
        "2026-07-15",
        "all",
      );
      expect(Number(withFar?.total)).toBe(2);
      expect(Number(withFar?.top10)).toBe(1);
    });
  });

  describe("distinctPageUrlsByPropertyId 90-day lower bound", () => {
    function daysAgoIso(days: number): string {
      const date = new Date();
      date.setUTCDate(date.getUTCDate() - days);
      return date.toISOString().slice(0, 10);
    }

    it("excludes a row just outside the 90-day window and includes one just inside, at both edges", async () => {
      await withCleanDb(async () => {
        const user = await makeUser();
        const project = await makeProject({ userId: user.id });
        const property = await makeGscProperty({
          projectId: project.id,
          userId: user.id,
        });

        // Just inside: exactly on the 90-day boundary (>= is inclusive).
        await makeDailyPage({
          propertyId: property.id,
          date: daysAgoIso(90),
          pageUrl: "https://example.com/just-inside",
        });
        // Just outside: one day older than the boundary.
        await makeDailyPage({
          propertyId: property.id,
          date: daysAgoIso(91),
          pageUrl: "https://example.com/just-outside",
        });

        const urls = await repo.distinctPageUrlsByPropertyId(property.id);

        expect(urls).toEqual(["https://example.com/just-inside"]);
      });
    });
  });

  describe("linkPageIdBatch / linkPageIdCountryBatch", () => {
    it("links each url to its own pageId in a single batched UPDATE, same as the per-url loop would", async () => {
      await withCleanDb(async () => {
        const user = await makeUser();
        const project = await makeProject({ userId: user.id });
        const property = await makeGscProperty({
          projectId: project.id,
          userId: user.id,
        });

        await makeDailyPage({
          propertyId: property.id,
          date: "2026-07-10",
          pageUrl: "https://example.com/a",
        });
        await makeDailyPage({
          propertyId: property.id,
          date: "2026-07-10",
          pageUrl: "https://example.com/b",
        });
        await makeDailyPageCountry({
          propertyId: property.id,
          date: "2026-07-10",
          pageUrl: "https://example.com/a",
          country: "deu",
        });

        const pageA = await makePage({
          projectId: project.id,
          url: "https://example.com/a",
        });
        const pageB = await makePage({
          projectId: project.id,
          url: "https://example.com/b",
        });
        const urlToPageId = new Map([
          ["https://example.com/a", pageA.id],
          ["https://example.com/b", pageB.id],
        ]);

        // Both take an explicit date window now (see LinkWindow): the
        // backfill walks the property's history in windows rather than
        // scanning every chunk in one unbounded statement. This one covers
        // the 2026-07-10 fixture rows.
        const window = { startDate: "2026-07-01", endDate: "2026-07-31" };
        await repo.linkPageIdBatch(property.id, urlToPageId, window);
        await repo.linkPageIdCountryBatch(property.id, urlToPageId, window);

        const rows = await repo.aggregatedPagesByDateRange(
          [property.id],
          "2026-07-01",
          "2026-07-15",
          "all",
          "2026-07-08",
          "2026-07-01",
        );
        const pageIdByUrl = Object.fromEntries(
          rows.map((r) => [r.pageUrl, Number(r.pageId)]),
        );
        expect(pageIdByUrl["https://example.com/a"]).toBe(pageA.id);
        expect(pageIdByUrl["https://example.com/b"]).toBe(pageB.id);
      });
    });

    it("no-ops without querying when the map is empty", async () => {
      await withCleanDb(async () => {
        await expect(
          repo.linkPageIdBatch(1, new Map()),
        ).resolves.toBeUndefined();
        await expect(
          repo.linkPageIdCountryBatch(1, new Map()),
        ).resolves.toBeUndefined();
      });
    });
  });
});
