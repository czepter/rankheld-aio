// The combined Search Performance lists: 401 and 404 as the Google routes,
// `source=google` equal to the Google route, `bing` from the weekly rows and
// `all` as one row per query and page over both sources. TEST_DATABASE_URL only.

import { beforeAll, expect, it, vi } from "vitest";

import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import {
  makeBingConnection,
  makeBingPageWeekly,
  makeBingQueryWeekly,
  makeBingSite,
  makeDailyPage,
  makeDailyQuery,
  makeGscProperty,
  makePage,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

type Handler = (event: never) => unknown;

// Whole Bing weeks: the anchors 2026-11-02 and 2026-11-09 lie inside.
const PERIOD = { startDate: "2026-11-01", endDate: "2026-11-30" };

describeIntegration("GET /api/projects/:cuid/search-performance/*", () => {
  let queries: Handler;
  let pages: Handler;
  let groups: Handler;
  let googleQueries: Handler;
  let googlePages: Handler;
  let googleGroups: Handler;

  beforeAll(async () => {
    queries = (
      await import("#server/api/projects/[cuid]/search-performance/queries.get")
    ).default as Handler;
    pages = (
      await import("#server/api/projects/[cuid]/search-performance/pages.get")
    ).default as Handler;
    groups = (
      await import("#server/api/projects/[cuid]/search-performance/groups/index.get")
    ).default as Handler;
    googleQueries = (await import("#server/api/projects/[cuid]/queries.get"))
      .default as Handler;
    googlePages = (await import("#server/api/projects/[cuid]/pages.get"))
      .default as Handler;
    googleGroups = (
      await import("#server/api/projects/[cuid]/groups/index.get")
    ).default as Handler;
  });

  const call = <T = unknown>(
    handler: Handler,
    cuid: string,
    query: Record<string, string>,
  ) =>
    callEndpoint<T>(handler as never, {
      params: { cuid },
      query: { ...PERIOD, ...query },
    });

  async function seed() {
    const owner = await makeUser();
    const project = await makeProject({
      userId: owner.id,
      rootUrl: "https://example.com",
    });
    const property = await makeGscProperty({
      projectId: project.id,
      userId: owner.id,
      propertyUrl: "sc-domain:example.com",
    });
    const connection = await makeBingConnection({ userId: owner.id });
    const site = await makeBingSite({
      projectId: project.id,
      bingConnectionId: connection.id,
    });
    const page = await makePage({
      projectId: project.id,
      url: "https://example.com/pricing",
      title: "Pricing",
      statusCode: 200,
    });

    await makeDailyQuery({
      propertyId: property.id,
      date: "2026-11-10",
      query: "alpha",
      clicks: 10,
      impressions: 100,
      position: 2,
    });
    await makeBingQueryWeekly({
      siteId: site.id,
      periodDate: "2026-11-09",
      query: "Alpha",
      clicks: 5,
      impressions: 100,
      avgClickPosition: 3,
      avgImpressionPosition: 6,
    });
    await makeBingQueryWeekly({
      siteId: site.id,
      periodDate: "2026-11-09",
      query: "only bing",
      clicks: 3,
      impressions: 30,
      avgClickPosition: 1,
      avgImpressionPosition: 4,
    });

    await makeDailyPage({
      propertyId: property.id,
      date: "2026-11-10",
      pageUrl: page.url,
      pageId: page.id,
      clicks: 10,
      impressions: 100,
      position: 2,
    });
    await makeBingPageWeekly({
      siteId: site.id,
      periodDate: "2026-11-09",
      pageUrl: "https://example.com/pricing/",
      clicks: 5,
      impressions: 100,
      avgImpressionPosition: 6,
    });
    await makeBingPageWeekly({
      siteId: site.id,
      periodDate: "2026-11-09",
      pageUrl: "https://example.com/unknown",
      clicks: 1,
      impressions: 10,
      avgImpressionPosition: 9,
    });
    return { owner, project };
  }

  it("answers 401 without a session and 404 for a foreign project", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser();
      const project = await makeProject({ userId: owner.id });
      const stranger = await makeUser();
      for (const handler of [queries, pages, groups]) {
        await mockSession(null);
        await expect(call(handler, "any", {})).rejects.toMatchObject({
          statusCode: 401,
        });
        await mockSession(stranger.id);
        await expect(
          call(handler, project.cuid, { source: "all" }),
        ).rejects.toMatchObject({ statusCode: 404 });
      }
    });
  });

  it("answers source=google exactly as the Google routes do", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed();
      await mockSession(owner.id);
      const pairs: [Handler, Handler][] = [
        [queries, googleQueries],
        [pages, googlePages],
        [groups, googleGroups],
      ];
      for (const [combined, google] of pairs) {
        expect(
          await call(combined, project.cuid, { source: "google" }),
        ).toEqual(await call(google, project.cuid, {}));
      }
    });
  });

  it("sums one row per normalized query for source=all", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed();
      await mockSession(owner.id);
      const result = await call<{
        queries: {
          query: string;
          clicks: number;
          impressions: number;
          ctr: number;
          position: number;
        }[];
      }>(queries, project.cuid, { source: "all" });
      const alpha = result.queries.filter(
        (q) => q.query.toLowerCase() === "alpha",
      );
      expect(alpha).toHaveLength(1);
      expect(alpha[0]).toMatchObject({
        clicks: 15,
        impressions: 200,
        ctr: 7.5,
        position: 4,
      });
      expect(result.queries.map((q) => q.query)).toContain("only bing");
    });
  });

  it("reads Bing alone for source=bing", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed();
      await mockSession(owner.id);
      const result = await call<{
        queries: { query: string; clicks: number }[];
        bing: { weeks: { from: string | null } };
      }>(queries, project.cuid, { source: "bing" });
      expect(result.queries.map((q) => q.clicks).sort()).toEqual([3, 5]);
      expect(result.bing.weeks.from).toBe("2026-11-09");
    });
  });

  it("falls back to Google for a country filter and tells why", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed();
      await mockSession(owner.id);
      const result = await call<{
        queries: unknown[];
        bing: { excludedReason: string | null };
      }>(queries, project.cuid, { source: "all", country: "deu" });
      expect(result.bing.excludedReason).toBe("country_filter");
      const bingOnly = await call<{ queries: unknown[] }>(
        queries,
        project.cuid,
        { source: "bing", country: "deu" },
      );
      expect(bingOnly.queries).toEqual([]);
    });
  });

  it("matches a Bing URL to its page and keeps an unknown URL as a row", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed();
      await mockSession(owner.id);
      const result = await call<{
        pages: {
          url: string;
          clicks: number;
          position: number | null;
          unmatched?: boolean;
        }[];
      }>(pages, project.cuid, { source: "all" });
      const pricing = result.pages.filter((p) => p.url.endsWith("/pricing"));
      expect(pricing).toHaveLength(1);
      expect(pricing[0]).toMatchObject({ clicks: 15, position: 4 });
      const unknown = result.pages.find((p) => p.url.endsWith("/unknown"));
      expect(unknown).toMatchObject({ clicks: 1, unmatched: true });
    });
  });
});
