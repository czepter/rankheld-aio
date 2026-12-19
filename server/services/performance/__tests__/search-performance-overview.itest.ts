// Search Performance overview (google, bing, all) against a real Postgres.
// TEST_DATABASE_URL only.

import { expect, it } from "vitest";

import type { SearchPerformanceOverviewData } from "~~/shared/types/search-performance";
import { getProjectOverview } from "#server/services/performance/overview";
import { getSearchPerformanceOverview } from "#server/services/performance/search-performance-overview";
import {
  makeBingConnection,
  makeBingPageWeekly,
  makeBingQueryWeekly,
  makeBingSite,
  makeBingTrafficDaily,
  makeDaily,
  makeDailyPage,
  makeDailyQuery,
  makeGscProperty,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

const FILTERS = {
  country: "all",
  startDate: "2026-11-01",
  endDate: "2026-11-30",
  compare: "previous" as const,
  brand: "all" as const,
};

const NOW = new Date("2026-12-01T12:00:00.000Z");

const seedGoogle = async (propertyId: number) => {
  await makeDaily({
    propertyId,
    date: "2026-11-03",
    clicks: 10,
    impressions: 100,
    position: 2,
  });
  await makeDaily({
    propertyId,
    date: "2026-11-10",
    clicks: 5,
    impressions: 100,
    position: 4,
  });
  await makeDailyQuery({
    propertyId,
    date: "2026-11-03",
    query: "alpha",
    clicks: 6,
    impressions: 100,
    position: 1,
  });
  await makeDailyQuery({
    propertyId,
    date: "2026-11-03",
    query: "shared",
    clicks: 4,
    impressions: 100,
    position: 3,
  });
  await makeDailyQuery({
    propertyId,
    date: "2026-11-10",
    query: "tail",
    clicks: 5,
    impressions: 100,
    position: 15,
  });
  await makeDailyPage({
    propertyId,
    date: "2026-11-03",
    pageUrl: "https://example.com/a",
    clicks: 5,
    impressions: 100,
    position: 2,
  });
};

const seedBing = async (siteId: number) => {
  await makeBingTrafficDaily({
    siteId,
    date: "2026-11-08",
    clicks: 3,
    impressions: 60,
  });
  await makeBingTrafficDaily({
    siteId,
    date: "2026-11-15",
    clicks: 2,
    impressions: 40,
  });
  await makeBingQueryWeekly({
    siteId,
    periodDate: "2026-11-07",
    query: "shared",
    clicks: 3,
    impressions: 100,
    avgClickPosition: 9,
    avgImpressionPosition: 9,
  });
  await makeBingQueryWeekly({
    siteId,
    periodDate: "2026-11-07",
    query: "bingonly",
    clicks: 2,
    impressions: 50,
    avgClickPosition: 2,
    avgImpressionPosition: 2,
  });
  await makeBingQueryWeekly({
    siteId,
    periodDate: "2026-11-14",
    query: "tail",
    clicks: 1,
    impressions: 100,
    avgClickPosition: 2,
    avgImpressionPosition: 2,
  });
  await makeBingPageWeekly({
    siteId,
    periodDate: "2026-11-07",
    pageUrl: "https://example.com/a/",
    clicks: 1,
    impressions: 40,
    avgClickPosition: 4,
    avgImpressionPosition: 4,
  });
};

const seed = async (options: { bing?: boolean; google?: boolean } = {}) => {
  const owner = await makeUser();
  const project = await makeProject({ userId: owner.id });
  const property = await makeGscProperty({
    projectId: project.id,
    userId: owner.id,
  });
  if (options.google !== false) await seedGoogle(property.id);
  let siteId: number | null = null;
  if (options.bing !== false) {
    const connection = await makeBingConnection({ userId: owner.id });
    const site = await makeBingSite({
      projectId: project.id,
      bingConnectionId: connection.id,
      siteUrl: "https://example.com/",
    });
    siteId = site.id;
    await seedBing(site.id);
  }
  return { owner, project, property, siteId };
};

describeIntegration("Search Performance overview", () => {
  it("answers source=google exactly like the Google overview", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed();
      const direct = await getProjectOverview(
        owner.id,
        project.cuid,
        FILTERS,
        NOW,
      );
      const viaSource = await getSearchPerformanceOverview(
        owner.id,
        project.cuid,
        FILTERS,
        "google",
        NOW,
      );
      expect(viaSource).toEqual(direct);
      expect(viaSource).not.toHaveProperty("source");
    });
  });

  it("refuses a foreign project", async () => {
    await withCleanDb(async () => {
      const { project } = await seed();
      const stranger = await makeUser();
      for (const source of ["google", "bing", "all"] as const) {
        await expect(
          getSearchPerformanceOverview(
            stranger.id,
            project.cuid,
            FILTERS,
            source,
            NOW,
          ),
        ).rejects.toMatchObject({ statusCode: 404 });
      }
    });
  });

  it("falls back to Google for source=all without a Bing site", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed({ bing: false });
      const google = await getProjectOverview(
        owner.id,
        project.cuid,
        FILTERS,
        NOW,
      );
      const all = await getSearchPerformanceOverview(
        owner.id,
        project.cuid,
        FILTERS,
        "all",
        NOW,
      );
      expect(all).toEqual({
        ...google,
        source: "google",
        bing: {
          connected: false,
          reauthRequired: false,
          bingExcludedReason: null,
          weeks: { from: null, to: null, droppedPartial: 0 },
        },
      });
    });
  });

  it("answers the not-connected state for source=bing without a site", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed({ bing: false });
      const result = await getSearchPerformanceOverview(
        owner.id,
        project.cuid,
        FILTERS,
        "bing",
        NOW,
      );
      expect(result).toMatchObject({
        source: "bing",
        totalClicks: 0,
        keywordsTotal: 0,
        topQueries: [],
        trend: [],
        bing: { connected: false },
      });
    });
  });

  it("excludes Bing under a country filter and keeps Google for all", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed();
      const filters = { ...FILTERS, country: "deu" };
      const bing = await getSearchPerformanceOverview(
        owner.id,
        project.cuid,
        filters,
        "bing",
        NOW,
      );
      expect(bing).toMatchObject({
        source: "bing",
        totalClicks: 0,
        bing: { connected: true, bingExcludedReason: "country_filter" },
      });
      const google = await getProjectOverview(
        owner.id,
        project.cuid,
        filters,
        NOW,
      );
      const all = await getSearchPerformanceOverview(
        owner.id,
        project.cuid,
        filters,
        "all",
        NOW,
      );
      expect(all).toMatchObject({
        source: "google",
        totalClicks: google.totalClicks,
        bing: { connected: true, bingExcludedReason: "country_filter" },
      });
    });
  });

  it("fills the same tiles from Bing data for source=bing", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed();
      const bing = (await getSearchPerformanceOverview(
        owner.id,
        project.cuid,
        FILTERS,
        "bing",
        NOW,
      )) as SearchPerformanceOverviewData;

      expect(bing.source).toBe("bing");
      expect(bing.totalClicks).toBe(5);
      expect(bing.totalImpressions).toBe(100);
      expect(bing.avgCtr).toBe(0.05);
      // (9 * 100 + 2 * 50 + 2 * 100) / 250
      expect(bing.avgPosition).toBe(4.8);
      expect(bing.keywordsTotal).toBe(3);
      expect(bing.keywordsTop1Total).toBe(0);
      expect(bing.keywordsTop3Total).toBe(2);
      expect(bing.keywordsTop10Total).toBe(3);
      expect(bing.pagesTotal).toBe(1);
      expect(bing.pagesTop10Total).toBe(1);
      expect(bing.bing!.weeks).toEqual({
        from: "2026-11-07",
        to: "2026-11-20",
        droppedPartial: 0,
      });
      expect(bing.trend.map((point) => point.date)).toEqual([
        "2026-11-08",
        "2026-11-15",
      ]);
      expect(bing.trendWeekly!.map((point) => point.date)).toEqual([
        "2026-11-07",
        "2026-11-14",
      ]);
      expect(bing.trendBySource!.google).toEqual([]);
      expect(bing.topQueries.map((row) => row.query)).toEqual([
        "shared",
        "bingonly",
        "tail",
      ]);
    });
  });

  it("combines Google and Bing for source=all", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed();
      const all = (await getSearchPerformanceOverview(
        owner.id,
        project.cuid,
        FILTERS,
        "all",
        NOW,
      )) as SearchPerformanceOverviewData;

      expect(all.source).toBe("all");
      expect(all.totalClicks).toBe(20);
      expect(all.totalImpressions).toBe(300);
      expect(all.avgCtr).toBe(0.0667);
      expect(all.avgPosition).toBeGreaterThan(0);

      // Union of alpha, shared, tail (Google) and shared, bingonly, tail.
      expect(all.keywordsTotal).toBe(4);
      expect(all.keywordsTop1Total).toBe(1);
      expect(all.keywordsTop3Total).toBe(2);
      expect(all.keywordsTop10Total).toBe(4);
      // One page, known to both sources under two URL spellings.
      expect(all.pagesTotal).toBe(1);
      expect(all.pagesTop10Total).toBe(1);

      expect(all.trendBySource!.google.length).toBeGreaterThan(0);
      expect(all.trendBySource!.bing.map((p) => p.clicks)).toEqual([3, 2]);
      const weekly = Object.fromEntries(
        all.trendWeekly!.map((point) => [point.date, point]),
      );
      expect(weekly["2026-11-07"]).toMatchObject({
        clicks: 8,
        keywordsTop3: 1,
        keywordsTop10: 2,
      });
      expect(weekly["2026-11-14"]).toMatchObject({
        clicks: 2,
        keywordsTop3: 1,
        keywordsTop10: 1,
      });
      // Stacked series sum to the combined daily series.
      const stacked = new Map<string, number>();
      for (const point of [
        ...all.trendBySource!.google,
        ...all.trendBySource!.bing,
      ]) {
        stacked.set(point.date, (stacked.get(point.date) ?? 0) + point.clicks);
      }
      for (const point of all.trend) {
        expect(point.clicks).toBe(stacked.get(point.date));
      }
      expect(
        all.topQueries.find((row) => row.query === "shared"),
      ).toMatchObject({ clicks: 7, impressions: 200 });
    });
  });
});
