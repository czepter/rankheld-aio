import { sql } from "drizzle-orm";
import { beforeAll, beforeEach, expect, it, vi } from "vitest";

import { db } from "#server/db";
import { getRedis } from "#server/infra/redis";
import { getProjectPages } from "#server/services/performance/pages-list";
import { getSearchPerformanceQueryInsights } from "#server/services/performance/search-performance-insights";
import { getSearchPerformanceOverview } from "#server/services/performance/search-performance-overview";
import { getSearchPerformanceQueries } from "#server/services/search-performance/queries";
import { newShareToken } from "#server/services/share/token";
import {
  callEndpointWithResponse,
  installNitroGlobals,
} from "#server/test/endpoint";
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
  makePage,
  makeProject,
  makeProjectShareLink,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import { displayProjectRelativeUrl } from "~/utils/prototype-format";

import type {
  SharePayload,
  ShareSearchPerformanceData,
} from "~~/shared/types/share";
import type { SearchPerformanceSource } from "~~/shared/utils/search-performance-sources";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

type Handler = Parameters<typeof callEndpointWithResponse>[0];
let route: Handler;

beforeAll(async () => {
  route = (await import("../[token].get")).default;
});

beforeEach(async () => {
  await getRedis().flushdb();
});

const day = (ago: number) =>
  new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);

/* The link's 28 days and the 28 before. */
const filters = () => ({
  country: "all",
  startDate: day(27),
  endDate: day(0),
  compare: "previous" as const,
  brand: "all" as const,
});

type Sources = { google?: boolean; bing?: boolean; periodDays?: 365 };

async function seed({ google = false, bing = false, periodDays }: Sources) {
  let propertyId = 0;
  const owner = (
    await makeUser({
      id: "ssp-owner",
      name: "FORBIDDEN-owner",
      email: "FORBIDDEN-owner@example.org",
    })
  ).id;
  const project = await makeProject({
    userId: owner,
    cuid: "ssp-project",
    name: "FORBIDDEN-project",
    rootUrl: "https://www.example.com/",
  });
  const page = await makePage({
    projectId: project.id,
    cuid: "FORBIDDEN-page",
    url: "https://example.com/a",
    title: "FORBIDDEN-title",
  });

  if (google) {
    const property = await makeGscProperty({
      projectId: project.id,
      userId: owner,
      propertyUrl: "sc-domain:forbidden-property.example",
    });
    propertyId = property.id;
    for (const [ago, clicks] of [
      [40, 4],
      [10, 10],
      [3, 6],
    ] as const) {
      const date = day(ago);
      await makeDaily({
        propertyId,
        date,
        clicks,
        impressions: 100,
        position: 3,
      });
      await makeDailyQuery({
        propertyId,
        date,
        query: "alpha",
        clicks,
        impressions: 80,
        position: 2,
      });
      await makeDailyPage({
        propertyId,
        date,
        pageUrl: page.url,
        pageId: page.id,
        clicks,
        impressions: 100,
        position: 3,
      });
    }
    await makeDailyQuery({
      propertyId,
      date: day(10),
      query: "beta",
      clicks: 2,
      impressions: 40,
      position: 12,
    });
  }

  if (bing) {
    const connection = await makeBingConnection({
      userId: owner,
      accountEmail: "FORBIDDEN-bing@example.org",
    });
    const site = await makeBingSite({
      projectId: project.id,
      bingConnectionId: connection.id,
      siteUrl: "https://forbidden-bing-site.example/",
    });
    const siteId = site.id;
    for (const [ago, clicks] of [
      [60, 1],
      [42, 2],
      [12, 7],
    ] as const) {
      await makeBingTrafficDaily({
        siteId,
        date: day(ago),
        clicks,
        impressions: 50,
      });
    }
    /* The week 60 days back lets the weekly rows reach over the previous
       period, as the daily traffic does. */
    for (const [ago, clicks] of [
      [60, 1],
      [42, 1],
      [14, 3],
    ] as const) {
      await makeBingQueryWeekly({
        siteId,
        periodDate: day(ago),
        query: "alpha",
        clicks,
        impressions: 30,
        avgImpressionPosition: 4,
      });
      await makeBingPageWeekly({
        siteId,
        periodDate: day(ago),
        pageUrl: page.url,
        pageId: page.id,
        clicks,
        impressions: 30,
        avgImpressionPosition: 4,
      });
    }
  }

  const { token, sha256 } = newShareToken();
  await makeProjectShareLink({
    projectId: project.id,
    tokenSha256: sha256,
    view: "project",
    areas: ["search_performance"],
    periodDays,
  });
  return { owner, project, page, token, propertyId };
}

async function shared(token: string) {
  const { statusCode, body } = await callEndpointWithResponse<SharePayload>(
    route,
    { method: "GET", params: { token } },
  );
  expect(statusCode).toBe(200);
  if (body.view !== "project" || body.data.area !== "search_performance") {
    throw new Error("not the search performance area");
  }
  return { body, search: body.data.search };
}

const oneDecimal = (value: number) => Math.round(value * 10) / 10;

/** `compared` and `previous` give exactly the changes the app shows. */
function expectAppChanges(
  search: ShareSearchPerformanceData,
  overview: Awaited<ReturnType<typeof getSearchPerformanceOverview>>,
) {
  const percent = (f: { compared: number | null; previous: number | null }) =>
    oneDecimal(((f.compared! - f.previous!) / f.previous!) * 100);
  expect(percent(search.clicks)).toBe(overview.clicksDeltaPercent);
  expect(percent(search.impressions)).toBe(overview.impressionsDeltaPercent);
  expect(oneDecimal((search.ctr.compared! - search.ctr.previous!) * 100)).toBe(
    overview.ctrDeltaPoints,
  );
  expect(
    oneDecimal(search.position.compared! - search.position.previous!),
  ).toBe(overview.positionDelta);
}

/** What the app's own services answer for the same period and source. */
async function expectAppFigures(
  owner: string,
  source: SearchPerformanceSource,
  search: ShareSearchPerformanceData,
) {
  const overview = await getSearchPerformanceOverview(
    owner,
    "ssp-project",
    filters(),
    source,
  );
  expect(search.clicks.value).toBe(overview.totalClicks);
  expect(search.impressions.value).toBe(overview.totalImpressions);
  expect(search.ctr.value).toBe(overview.avgCtr);
  expect(search.position.value).toBe(overview.avgPosition);

  expectAppChanges(search, overview);

  const { queries } = await getSearchPerformanceQueries(
    owner,
    "ssp-project",
    filters(),
    source,
  );
  expect(search.queries.map((row) => [row.query, row.clicks])).toEqual(
    (queries as { query: string; clicks: number; isSynthetic?: boolean }[])
      .filter((row) => !row.isSynthetic)
      .slice(0, 10)
      .map((row) => [row.query, row.clicks]),
  );

  const listed =
    source === "google"
      ? (await getProjectPages(owner, "ssp-project", filters(), null, false))
          .pages
      : overview.topPages;
  expect(search.pages).toEqual(
    (listed as { url: string; clicks: number; impressions: number }[])
      .filter((row) => row.clicks > 0)
      .slice(0, 5)
      .map((row) => ({
        path: displayProjectRelativeUrl(row.url, "example.com"),
        clicks: row.clicks,
        impressions: row.impressions,
      })),
  );

  const insights = await getSearchPerformanceQueryInsights(
    owner,
    "ssp-project",
    filters(),
    source,
  );
  expect(search.positions).toEqual(
    insights.positionBuckets.map((row) => ({
      key: row.bucket,
      clicks: row.clicks,
    })),
  );
}

describeIntegration("shared search performance area", () => {
  it("answers the Search Console figures alone", async () => {
    await withCleanDb(async () => {
      const w = await seed({ google: true });
      const { body, search } = await shared(w.token);
      expect(search.sources).toEqual(["google"]);
      expect(search.clicks).toEqual({ value: 16, compared: 16, previous: 4 });
      expect(search.comparedSources).toEqual(["google"]);
      expect(search.positionsFrom).toBeNull();
      expect(search.days).toEqual([
        { date: day(10), google: 10, bing: 0 },
        { date: day(3), google: 6, bing: 0 },
      ]);
      expect(search.queries).toEqual([
        {
          query: "alpha",
          clicks: 16,
          comparedClicks: 16,
          previousClicks: 4,
          position: 2,
        },
        {
          query: "beta",
          clicks: 2,
          comparedClicks: null,
          previousClicks: null,
          position: 12,
        },
      ]);
      expect(search.pages).toEqual([
        { path: "/a", clicks: 16, impressions: 200 },
      ]);
      expect(body.updatedAt).toBe(`${day(3)}T00:00:00.000Z`);
      await expectAppFigures(w.owner, "google", search);
    });
  });

  it("answers Bing alone without Search Console", async () => {
    await withCleanDb(async () => {
      const w = await seed({ bing: true });
      const { body, search } = await shared(w.token);
      expect(search.sources).toEqual(["bing"]);
      expect(search.clicks).toEqual({ value: 7, compared: 7, previous: 2 });
      expect(search.comparedSources).toEqual(["bing"]);
      expect(search.days).toEqual([{ date: day(12), google: 0, bing: 7 }]);
      expect(search.queries).toMatchObject([
        { query: "alpha", clicks: 3, comparedClicks: 3, previousClicks: 1 },
      ]);
      expect(body.updatedAt).toBe(`${day(12)}T00:00:00.000Z`);
      await expectAppFigures(w.owner, "bing", search);
    });
  });

  it("adds both up", async () => {
    await withCleanDb(async () => {
      const w = await seed({ google: true, bing: true });
      const { search } = await shared(w.token);
      expect(search.sources).toEqual(["google", "bing"]);
      expect(search.clicks).toEqual({ value: 23, compared: 23, previous: 6 });
      expect(search.comparedSources).toEqual(["google", "bing"]);
      expect(search.days).toEqual([
        { date: day(12), google: 0, bing: 7 },
        { date: day(10), google: 10, bing: 0 },
        { date: day(3), google: 6, bing: 0 },
      ]);
      expect(search.queries[0]).toMatchObject({
        query: "alpha",
        clicks: 19,
        comparedClicks: 19,
        previousClicks: 5,
      });
      await expectAppFigures(w.owner, "all", search);
    });
  });

  it("compares Google alone where Bing does not reach back", async () => {
    await withCleanDb(async () => {
      const w = await seed({ google: true, bing: true });
      await db.execute(
        sql`DELETE FROM bing_traffic_daily WHERE date < ${day(27)}`,
      );
      await db.execute(
        sql`DELETE FROM bing_query_weekly WHERE period_date < ${day(27)}`,
      );
      const { search } = await shared(w.token);
      expect(search.sources).toEqual(["google", "bing"]);
      expect(search.comparedSources).toEqual(["google"]);
      expect(search.clicks).toEqual({ value: 23, compared: 16, previous: 4 });
      expect(search.queries[0]).toMatchObject({
        query: "alpha",
        clicks: 19,
        comparedClicks: 16,
        previousClicks: 4,
      });
      expectAppChanges(
        search,
        await getSearchPerformanceOverview(
          w.owner,
          "ssp-project",
          filters(),
          "all",
        ),
      );
    });
  });

  it("compares queries over Google when only Bing's weekly rows start late", async () => {
    await withCleanDb(async () => {
      const w = await seed({ google: true, bing: true });
      await db.execute(
        sql`DELETE FROM bing_query_weekly WHERE period_date < ${day(27)}`,
      );
      const { search } = await shared(w.token);
      expect(search.clicks).toEqual({ value: 23, compared: 23, previous: 6 });
      expect(search.queries[0]).toMatchObject({
        query: "alpha",
        clicks: 19,
        comparedClicks: 16,
        previousClicks: 4,
      });
    });
  });

  it("states no comparison for Bing alone without history", async () => {
    await withCleanDb(async () => {
      const w = await seed({ bing: true });
      await db.execute(
        sql`DELETE FROM bing_traffic_daily WHERE date < ${day(27)}`,
      );
      await db.execute(
        sql`DELETE FROM bing_query_weekly WHERE period_date < ${day(27)}`,
      );
      const { search } = await shared(w.token);
      expect(search.comparedSources).toEqual([]);
      expect(search.clicks).toEqual({
        value: 7,
        compared: null,
        previous: null,
      });
      expect(search.queries[0]).toMatchObject({
        comparedClicks: null,
        previousClicks: null,
      });
    });
  });

  it("leaves the changes unrounded before they are subtracted", async () => {
    await withCleanDb(async () => {
      const w = await seed({ google: true });
      await makeDaily({
        propertyId: w.propertyId,
        date: day(39),
        clicks: 1,
        impressions: 200,
        position: 7,
      });
      const { search } = await shared(w.token);
      expect(search.ctr.previous).toBeCloseTo(5 / 300, 12);
      await expectAppFigures(w.owner, "google", search);
    });
  });

  it("finds a query of another spelling in the previous period", async () => {
    await withCleanDb(async () => {
      const w = await seed({ google: true });
      for (const [ago, query, clicks] of [
        [40, "Gamma", 3],
        [39, "GAMMA", 2],
        [10, "gamma", 40],
      ] as const) {
        await makeDailyQuery({
          propertyId: w.propertyId,
          date: day(ago),
          query,
          clicks,
          impressions: 100,
          position: 4,
        });
      }
      const { search } = await shared(w.token);
      expect(search.queries[0]).toMatchObject({
        query: "gamma",
        comparedClicks: 40,
        previousClicks: 5,
      });
    });
  });

  it("says from when the position figures of a long link are", async () => {
    await withCleanDb(async () => {
      const w = await seed({ google: true, periodDays: 365 });
      const { body, search } = await shared(w.token);
      expect(search.positionsFrom).toBe(day(90));
      expect(body.from).toBe(day(364));
    });
  });

  it("answers empty data with nothing connected", async () => {
    await withCleanDb(async () => {
      const w = await seed({});
      const { body, search } = await shared(w.token);
      const none = { value: null, compared: null, previous: null };
      expect(body.updatedAt).toBeNull();
      expect(search).toEqual({
        sources: [],
        comparedSources: [],
        clicks: none,
        impressions: none,
        ctr: none,
        position: none,
        days: [],
        queries: [],
        pages: [],
        positions: [],
        positionsFrom: null,
      });
    });
  });

  it("carries nothing private, queues nothing and calls nobody", async () => {
    await withCleanDb(async () => {
      const w = await seed({ google: true, bing: true });
      const fetch = vi.spyOn(globalThis, "fetch");
      try {
        const { body } = await shared(w.token);
        expect(fetch).not.toHaveBeenCalled();
        const text = JSON.stringify(body).toLowerCase();
        for (const value of [
          "forbidden",
          "ssp-owner",
          "ssp-project",
          "sc-domain",
          "test-",
          '"id"',
          "cuid",
          "title",
        ]) {
          expect(text).not.toContain(value);
        }
      } finally {
        fetch.mockRestore();
      }
      /* BullMQ keeps every job under `bull:`. */
      expect(await getRedis().keys("bull:*")).toEqual([]);
    });
  });
});
