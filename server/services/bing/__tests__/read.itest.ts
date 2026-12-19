// Bing read services against a real Postgres. TEST_DATABASE_URL only.

import { expect, it } from "vitest";

import * as bingCrawlIssueRepo from "#server/repositories/bing-crawl-issue.repo";
import * as bingLinkCountRepo from "#server/repositories/bing-link-count.repo";
import {
  assertBingReadAccess,
  getBingCrawl,
  getBingOverview,
  getBingPage,
  getBingQuery,
  getBingUrlLinks,
  listBingCrawlIssues,
  listBingGroups,
  listBingLinkCounts,
  listBingPages,
  listBingQueries,
} from "#server/services/bing/read";
import {
  makeBingConnection,
  makeBingCrawlDaily,
  makeBingPageWeekly,
  makeBingQueryWeekly,
  makeBingSite,
  makeBingTrafficDaily,
  makeKeywordGroup,
  makeKeywordGroupRule,
  makePage,
  makePageGroup,
  makePageGroupRule,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

const FILTERS = {
  country: "all",
  startDate: "2026-11-01",
  endDate: "2026-12-31",
  compare: "previous" as const,
  brand: "all" as const,
};

const seed = async () => {
  const owner = await makeUser();
  const project = await makeProject({ userId: owner.id });
  const connection = await makeBingConnection({ userId: owner.id });
  const site = await makeBingSite({
    projectId: project.id,
    bingConnectionId: connection.id,
    siteUrl: "https://example.com/",
  });
  return { owner, project, connection, site };
};

const seedWeeks = async (siteId: number) => {
  // Whole weeks of the period: 7.11. and 14.11.
  await makeBingQueryWeekly({
    siteId,
    periodDate: "2026-11-07",
    query: "alpha",
    clicks: 4,
    impressions: 40,
    avgClickPosition: 1,
    avgImpressionPosition: 2,
  });
  await makeBingQueryWeekly({
    siteId,
    periodDate: "2026-11-14",
    query: "alpha",
    clicks: 0,
    impressions: 60,
    avgClickPosition: 0,
    avgImpressionPosition: 6,
  });
  await makeBingQueryWeekly({
    siteId,
    periodDate: "2026-11-14",
    query: "beta",
    clicks: 1,
    impressions: 10,
    avgClickPosition: 3,
    avgImpressionPosition: 3,
  });
  // Cut by the period's edges: 31.10. to 6.11. and 26.12. to 1.1.
  await makeBingQueryWeekly({
    siteId,
    periodDate: "2026-10-31",
    query: "alpha",
    clicks: 100,
    impressions: 1000,
    avgClickPosition: 1,
    avgImpressionPosition: 1,
  });
  await makeBingQueryWeekly({
    siteId,
    periodDate: "2026-12-26",
    query: "gamma",
    clicks: 50,
    impressions: 500,
    avgClickPosition: 1,
    avgImpressionPosition: 1,
  });
  // The compare period (31.8. to 31.10.): 10.10. is a whole week.
  await makeBingQueryWeekly({
    siteId,
    periodDate: "2026-10-10",
    query: "alpha",
    clicks: 2,
    impressions: 50,
    avgClickPosition: 2,
    avgImpressionPosition: 8,
  });
  await makeBingTrafficDaily({
    siteId,
    date: "2026-11-01",
    clicks: 5,
    impressions: 50,
  });
  await makeBingTrafficDaily({
    siteId,
    date: "2026-11-02",
    clicks: 5,
    impressions: 150,
  });
  await makeBingTrafficDaily({
    siteId,
    date: "2026-10-31",
    clicks: 5,
    impressions: 100,
  });
};

describeIntegration("Bing read services", () => {
  it("answers connected: false when the project has no Bing site", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser();
      const project = await makeProject({ userId: owner.id });
      expect(await getBingOverview(owner.id, project.cuid, FILTERS)).toEqual({
        connected: false,
      });
      expect(await listBingQueries(owner.id, project.cuid, FILTERS)).toEqual({
        connected: false,
      });
      expect(await getBingCrawl(owner.id, project.cuid, FILTERS)).toEqual({
        connected: false,
      });
    });
  });

  it("answers 404 for another user's project", async () => {
    await withCleanDb(async () => {
      const { project } = await seed();
      const stranger = await makeUser();
      await expect(
        getBingOverview(stranger.id, project.cuid, FILTERS),
      ).rejects.toMatchObject({ statusCode: 404 });
      await expect(
        assertBingReadAccess(stranger.id, project.cuid),
      ).rejects.toMatchObject({ statusCode: 404 });
    });
  });

  it("builds the overview from daily totals and whole weeks only", async () => {
    await withCleanDb(async () => {
      const { owner, project, site } = await seed();
      await seedWeeks(site.id);

      const result = await getBingOverview(owner.id, project.cuid, FILTERS);
      expect(result).toMatchObject({
        connected: true,
        bingExcludedReason: null,
        granularity: { totals: "day", lists: "week" },
        weeks: { from: "2026-11-07", to: "2026-11-20", droppedPartial: 2 },
        totalClicks: 10,
        totalImpressions: 200,
        avgCtr: 0.05,
        clicksDeltaPercent: 100,
        impressionsDeltaPercent: 100,
      });
      if (!result.connected) throw new Error("expected a site");
      // Impression-weighted over the whole weeks only: (2*40 + 6*60 + 3*10) / 110.
      expect(result.avgPosition).toBe(4.27);
      // Previous period position 8: 4.27 - 8, rounded to one decimal.
      expect(result.positionDelta).toBe(-3.7);
      expect(result.trend).toEqual([
        { date: "2026-11-01", clicks: 5, impressions: 50 },
        { date: "2026-11-02", clicks: 5, impressions: 150 },
      ]);
      expect(result.topQueries.map((row) => row.query)).toEqual([
        "alpha",
        "beta",
      ]);
      expect(result.topQueries[0]).toMatchObject({
        clicks: 4,
        impressions: 100,
        ctr: 4,
        position: 4.4,
        clickPosition: 1,
        change: 3.6,
      });
    });
  });

  it("reports an empty payload and the reason for filters Bing cannot honour", async () => {
    await withCleanDb(async () => {
      const { owner, project, site } = await seed();
      await seedWeeks(site.id);

      const country = await getBingOverview(owner.id, project.cuid, {
        ...FILTERS,
        country: "deu",
      });
      expect(country).toMatchObject({
        connected: true,
        bingExcludedReason: "country_filter",
        totalClicks: 0,
        topQueries: [],
      });

      const brandPages = await listBingPages(owner.id, project.cuid, {
        ...FILTERS,
        brand: "branded",
      });
      expect(brandPages).toMatchObject({
        bingExcludedReason: "brand_filter",
        pages: [],
      });
    });
  });

  it("keeps the click position over rows with clicks and pages the list", async () => {
    await withCleanDb(async () => {
      const { owner, project, site } = await seed();
      await seedWeeks(site.id);

      const all = await listBingQueries(owner.id, project.cuid, FILTERS, {
        sort: "clicks",
      });
      if (!all.connected) throw new Error("expected a site");
      expect(all.total).toBe(2);
      expect(all.queries[0]).toMatchObject({
        query: "alpha",
        clickPosition: 1,
        position: 4.4,
      });

      const second = await listBingQueries(owner.id, project.cuid, FILTERS, {
        limit: 1,
        offset: 1,
      });
      if (!second.connected) throw new Error("expected a site");
      expect(second.queries.map((row) => row.query)).toEqual(["beta"]);
      expect(second.total).toBe(2);

      const searched = await listBingQueries(owner.id, project.cuid, FILTERS, {
        search: "bet",
      });
      if (!searched.connected) throw new Error("expected a site");
      expect(searched.queries.map((row) => row.query)).toEqual(["beta"]);
    });
  });

  it("splits queries by brand on the query text", async () => {
    await withCleanDb(async () => {
      const { owner, project, site } = await seed();
      await seedWeeks(site.id);
      // No brand term exists, so nothing is brand and everything is non-brand.
      const branded = await listBingQueries(owner.id, project.cuid, {
        ...FILTERS,
        brand: "branded",
      });
      const nonBranded = await listBingQueries(owner.id, project.cuid, {
        ...FILTERS,
        brand: "non_branded",
      });
      if (!branded.connected || !nonBranded.connected) throw new Error("site");
      expect(branded.total).toBe(0);
      expect(nonBranded.total).toBe(2);
    });
  });

  it("returns no rows and the dropped weeks for a period without a whole week", async () => {
    await withCleanDb(async () => {
      const { owner, project, site } = await seed();
      await seedWeeks(site.id);
      const result = await listBingQueries(owner.id, project.cuid, {
        ...FILTERS,
        startDate: "2026-11-08",
        endDate: "2026-11-13",
      });
      if (!result.connected) throw new Error("expected a site");
      expect(result.queries).toEqual([]);
      expect(result.weeks.from).toBeNull();
      expect(result.weeks.droppedPartial).toBe(1);
    });
  });

  it("returns the weekly series of one query", async () => {
    await withCleanDb(async () => {
      const { owner, project, site } = await seed();
      await seedWeeks(site.id);
      const detail = await getBingQuery(
        owner.id,
        project.cuid,
        FILTERS,
        "alpha",
      );
      if (!detail.connected) throw new Error("expected a site");
      expect(detail.series.map((point) => point.date)).toEqual([
        "2026-11-07",
        "2026-11-14",
      ]);
      expect(detail.series[1]).toMatchObject({
        clicks: 0,
        position: 6,
        clickPosition: null,
      });
    });
  });

  it("matches pages to project pages and keeps the rest unmatched", async () => {
    await withCleanDb(async () => {
      const { owner, project, site } = await seed();
      const page = await makePage({
        projectId: project.id,
        url: "https://example.com/blog",
        title: "Blog",
      });
      await makeBingPageWeekly({
        siteId: site.id,
        periodDate: "2026-11-07",
        pageUrl: "https://example.com/blog/",
        clicks: 3,
        impressions: 30,
        avgClickPosition: 2,
        avgImpressionPosition: 5,
      });
      await makeBingPageWeekly({
        siteId: site.id,
        periodDate: "2026-11-07",
        pageUrl: "https://example.com/elsewhere",
        clicks: 1,
        impressions: 5,
        avgClickPosition: 4,
        avgImpressionPosition: 9,
      });
      await makeBingQueryWeekly({
        siteId: site.id,
        periodDate: "2026-11-07",
        query: "x",
      });

      const result = await listBingPages(owner.id, project.cuid, FILTERS);
      if (!result.connected) throw new Error("expected a site");
      const blog = result.pages.find((row) => row.url.endsWith("/blog/"));
      const other = result.pages.find((row) => row.url.endsWith("/elsewhere"));
      expect(blog).toMatchObject({
        id: page.cuid,
        pageId: page.cuid,
        title: "Blog",
        clicks: 3,
      });
      expect(other).toMatchObject({
        id: "https://example.com/elsewhere",
        pageId: null,
      });

      const detail = await getBingPage(
        owner.id,
        project.cuid,
        FILTERS,
        "https://example.com/blog/",
      );
      if (!detail.connected) throw new Error("expected a site");
      expect(detail.pageId).toBe(page.cuid);
      expect(detail.series).toHaveLength(1);
    });
  });

  it("sums groups over member queries and counts members without a Bing row", async () => {
    await withCleanDb(async () => {
      const { owner, project, site } = await seed();
      await seedWeeks(site.id);
      const group = await makeKeywordGroup({
        projectId: project.id,
        name: "Alles",
      });
      await makeKeywordGroupRule({
        groupId: group.id,
        mode: "contains",
        term: "a",
        normalizedTerm: "a",
      });
      const result = await listBingGroups(
        owner.id,
        project.cuid,
        FILTERS,
        "query",
      );
      if (!result.connected) throw new Error("expected a site");
      // "alpha" and "beta" contain an a; "gamma" sits in a cut week.
      expect(result.groups).toHaveLength(1);
      expect(result.groups[0]).toMatchObject({
        groupId: group.cuid,
        clicks: 5,
        impressions: 110,
        matchedMembers: 2,
        totalMembers: 2,
      });
    });
  });

  it("sums page groups through the page identity key", async () => {
    await withCleanDb(async () => {
      const { owner, project, site } = await seed();
      await makePage({
        projectId: project.id,
        url: "https://example.com/blog/a",
      });
      await makePage({
        projectId: project.id,
        url: "https://example.com/blog/b",
      });
      await makeBingPageWeekly({
        siteId: site.id,
        periodDate: "2026-11-07",
        pageUrl: "https://example.com/blog/a/",
        clicks: 2,
        impressions: 20,
        avgImpressionPosition: 4,
      });
      await makeBingQueryWeekly({
        siteId: site.id,
        periodDate: "2026-11-07",
        query: "x",
      });
      const group = await makePageGroup({
        projectId: project.id,
        name: "Blog",
      });
      await makePageGroupRule({
        groupId: group.id,
        field: "url",
        mode: "contains",
        term: "/blog/",
        normalizedTerm: "/blog/",
      });
      const result = await listBingGroups(
        owner.id,
        project.cuid,
        FILTERS,
        "page",
      );
      if (!result.connected) throw new Error("expected a site");
      expect(result.groups[0]).toMatchObject({
        clicks: 2,
        impressions: 20,
        position: 4,
        matchedMembers: 1,
        totalMembers: 2,
      });
    });
  });

  it("serves crawl stats, decoded issues and link counts", async () => {
    await withCleanDb(async () => {
      const { owner, project, site } = await seed();
      await makeBingCrawlDaily({
        siteId: site.id,
        date: "2026-12-01",
        crawledPages: 10,
        crawlErrors: 2,
      });
      await bingCrawlIssueRepo.replaceSnapshot(site.id, "2026-12-01", [
        {
          url: "https://example.com/a",
          httpCode: 404,
          issuesFlags: 4 | 128,
          inLinks: 3,
        },
        {
          url: "https://example.com/b",
          httpCode: 301,
          issuesFlags: 1,
          inLinks: 1,
        },
      ]);
      await bingLinkCountRepo.replaceSnapshot(site.id, "2026-12-01", [
        { pageUrl: "https://example.com/a", linkCount: 7 },
        { pageUrl: "https://example.com/b", linkCount: 2 },
      ]);

      const crawl = await getBingCrawl(owner.id, project.cuid, FILTERS);
      if (!crawl.connected) throw new Error("expected a site");
      expect(crawl.latest).toMatchObject({ crawledPages: 10, crawlErrors: 2 });
      expect(crawl.issues).toMatchObject({
        capturedOn: "2026-12-01",
        total: 2,
      });
      expect(crawl.links).toMatchObject({
        capturedOn: "2026-12-01",
        total: 9,
      });

      const issues = await listBingCrawlIssues(owner.id, project.cuid, {
        flag: 4,
      });
      if (!issues.connected) throw new Error("expected a site");
      expect(issues.total).toBe(1);
      expect(issues.issues[0]).toMatchObject({
        url: "https://example.com/a",
        flags: 132,
        issues: [
          { bit: 4, key: "clientError4xx" },
          { bit: 128, key: "unknown" },
        ],
      });

      const links = await listBingLinkCounts(owner.id, project.cuid, {
        search: "/a",
      });
      if (!links.connected) throw new Error("expected a site");
      expect(links.links).toEqual([
        { url: "https://example.com/a", linkCount: 7, pageId: null },
      ]);
    });
  });

  it("refuses a URL of another host and a connection that needs reauth", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed();
      await expect(
        getBingUrlLinks(owner.id, project.cuid, {
          url: "https://other.example.org/x",
        }),
      ).rejects.toMatchObject({ statusCode: 400 });

      const reauthOwner = await makeUser();
      const reauthProject = await makeProject({ userId: reauthOwner.id });
      const connection = await makeBingConnection({
        userId: reauthOwner.id,
        reauthRequiredAt: new Date("2026-12-01T00:00:00Z"),
      });
      await makeBingSite({
        projectId: reauthProject.id,
        bingConnectionId: connection.id,
        siteUrl: "https://example.com/",
      });
      await expect(
        getBingUrlLinks(reauthOwner.id, reauthProject.cuid, {
          url: "https://example.com/x",
        }),
      ).rejects.toMatchObject({ statusCode: 409 });
    });
  });
});
