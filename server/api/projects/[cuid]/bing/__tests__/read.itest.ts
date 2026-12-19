// The Bing read routes: 401 without a session, 404 for a foreign project,
// 400 for bad parameters, and the 200 "not connected" payload. TEST_DATABASE_URL only.

import { beforeAll, expect, it, vi } from "vitest";

import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import {
  makeBingConnection,
  makeBingQueryWeekly,
  makeBingSite,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

type Handler =
  typeof import("#server/api/projects/[cuid]/bing/overview.get").default;

const ROUTES = [
  "overview",
  "queries",
  "query",
  "pages",
  "page",
  "groups",
  "crawl",
  "crawl-issues",
  "link-counts",
  "url-links",
] as const;

type Route = (typeof ROUTES)[number];

describeIntegration("GET /api/projects/:cuid/bing/* read routes", () => {
  const handlers = {} as Record<Route, Handler>;

  beforeAll(async () => {
    const loaders: Record<Route, () => Promise<{ default: unknown }>> = {
      overview: () => import("#server/api/projects/[cuid]/bing/overview.get"),
      queries: () => import("#server/api/projects/[cuid]/bing/queries.get"),
      query: () => import("#server/api/projects/[cuid]/bing/query.get"),
      pages: () => import("#server/api/projects/[cuid]/bing/pages.get"),
      page: () => import("#server/api/projects/[cuid]/bing/page.get"),
      groups: () => import("#server/api/projects/[cuid]/bing/groups.get"),
      crawl: () => import("#server/api/projects/[cuid]/bing/crawl.get"),
      "crawl-issues": () =>
        import("#server/api/projects/[cuid]/bing/crawl-issues.get"),
      "link-counts": () =>
        import("#server/api/projects/[cuid]/bing/link-counts.get"),
      "url-links": () =>
        import("#server/api/projects/[cuid]/bing/url-links.get"),
    };
    for (const route of ROUTES) {
      handlers[route] = (await loaders[route]()).default as Handler;
    }
  });

  // Valid parameters per route, so the 401 and 404 checks reach their guard.
  const VALID: Record<Route, Record<string, string>> = {
    overview: {},
    queries: {},
    query: { query: "alpha" },
    pages: {},
    page: { url: "https://example.com/a" },
    groups: {},
    crawl: {},
    "crawl-issues": {},
    "link-counts": {},
    "url-links": { url: "https://example.com/a" },
  };

  it("answers 401 without a session on every route", async () => {
    await withCleanDb(async () => {
      await mockSession(null);
      for (const route of ROUTES) {
        await expect(
          callEndpoint(handlers[route], {
            params: { cuid: "any" },
            query: VALID[route],
          }),
        ).rejects.toMatchObject({ statusCode: 401 });
      }
    });
  });

  it("answers 404 for a foreign project, also when the query is invalid", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser();
      const project = await makeProject({ userId: owner.id });
      const stranger = await makeUser();
      await mockSession(stranger.id);
      for (const route of ROUTES) {
        await expect(
          callEndpoint(handlers[route], {
            params: { cuid: project.cuid },
            query: VALID[route],
          }),
        ).rejects.toMatchObject({ statusCode: 404 });
        await expect(
          callEndpoint(handlers[route], {
            params: { cuid: project.cuid },
            query: { limit: "0", url: "nope", query: "", kind: "x" },
          }),
        ).rejects.toMatchObject({ statusCode: 404 });
      }
    });
  });

  it("answers 400 for parameters that do not parse", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser();
      const project = await makeProject({ userId: owner.id });
      await mockSession(owner.id);
      const bad: [Route, Record<string, string>][] = [
        ["queries", { limit: "9999" }],
        ["queries", { sort: "nonsense" }],
        ["queries", { offset: "-1" }],
        ["pages", { direction: "sideways" }],
        ["query", {}],
        ["page", { url: "not a url" }],
        ["groups", { kind: "everything" }],
        ["crawl-issues", { flag: "0" }],
        ["link-counts", { limit: "0" }],
        ["url-links", { url: "ftp://" }],
        ["url-links", {}],
      ];
      for (const [route, query] of bad) {
        await expect(
          callEndpoint(handlers[route], {
            params: { cuid: project.cuid },
            query,
          }),
        ).rejects.toMatchObject({ statusCode: 400 });
      }
    });
  });

  it("answers 200 with connected: false when the project has no Bing site", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser();
      const project = await makeProject({ userId: owner.id });
      await mockSession(owner.id);
      for (const route of ROUTES) {
        expect(
          await callEndpoint(handlers[route], {
            params: { cuid: project.cuid },
            query: VALID[route],
          }),
        ).toEqual({ connected: false });
      }
    });
  });

  it("serves the weekly queries with the Google parameter names", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser();
      const project = await makeProject({ userId: owner.id });
      const connection = await makeBingConnection({ userId: owner.id });
      const site = await makeBingSite({
        projectId: project.id,
        bingConnectionId: connection.id,
      });
      await makeBingQueryWeekly({
        siteId: site.id,
        periodDate: "2026-11-07",
        query: "alpha",
        clicks: 2,
        impressions: 20,
        avgClickPosition: 1,
        avgImpressionPosition: 3,
      });
      await mockSession(owner.id);

      const result = await callEndpoint<{
        connected: boolean;
        queries: { query: string; ctr: number; position: number }[];
        granularity: string;
      }>(handlers.queries, {
        params: { cuid: project.cuid },
        query: { startDate: "2026-11-01", endDate: "2026-12-31", limit: "10" },
      });
      expect(result.connected).toBe(true);
      expect(result.granularity).toBe("week");
      expect(result.queries).toMatchObject([
        { query: "alpha", ctr: 10, position: 3 },
      ]);
    });
  });
});
