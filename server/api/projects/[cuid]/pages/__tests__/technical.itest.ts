import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

import { db } from "#server/db";
import {
  pageInspectionEvents,
  recommendationRuns,
} from "#server/db/schema.postgres";
import type { ProjectPagesTechnicalResult } from "#server/services/performance/pages-list";

import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import {
  makeCwvRun,
  makeDailyPage,
  makeGscProperty,
  makePage,
  makePageStateEvent,
  makeProject,
  makeSitemapUrlMembershipEvent,
  makeUser,
  FIXED_NOW,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

// Fixtures are stamped at FIXED_NOW, but the lookback windows read the wall
// clock — without a frozen Date this test rots once FIXED_NOW ages out.
beforeEach(() => {
  vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
});

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

describeIntegration("GET /api/projects/:cuid/pages/technical", () => {
  let handler: typeof import("#server/api/projects/[cuid]/pages/technical.get").default;

  beforeAll(async () => {
    handler = (await import("#server/api/projects/[cuid]/pages/technical.get"))
      .default;
  });

  it("classifies each page's lifecycle state, CWV status, and sitemap membership, independent of GSC/date range", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "pages-technical-owner" });
      const project = await makeProject({
        userId: owner.id,
        cuid: "char-project-pages-technical",
        rootUrl: "https://pages-technical.example.com",
      });

      const live = await makePage({
        projectId: project.id,
        url: "https://pages-technical.example.com/live",
        statusCode: 200,
      });
      await makeCwvRun({
        pageId: live.id,
        projectId: project.id,
        lcp: 1.5,
        inp: 100,
        cls: 0.05,
      });

      await makePage({
        projectId: project.id,
        url: "https://pages-technical.example.com/redirected",
        statusCode: 301,
      });

      // A redirect is not itself listed; its target is, spelled with a slash.
      const movedListed = await makePage({
        projectId: project.id,
        url: "https://pages-technical.example.com/moved-listed",
        statusCode: 301,
      });
      await makePageStateEvent({
        pageId: movedListed.id,
        projectId: project.id,
        statusCode: 301,
        finalUrl: "https://pages-technical.example.com/target/",
      });
      await makeSitemapUrlMembershipEvent({
        projectId: project.id,
        sitemapId: "https://pages-technical.example.com/sitemap.xml",
        pageUrl: "https://pages-technical.example.com/target/",
        event: "added",
      });

      const rescued = await makePage({
        projectId: project.id,
        url: "https://pages-technical.example.com/rescued",
        statusCode: 404,
      });
      await makeSitemapUrlMembershipEvent({
        projectId: project.id,
        sitemapId: "https://pages-technical.example.com/sitemap.xml",
        pageUrl: rescued.url,
        event: "added",
      });

      await makePage({
        projectId: project.id,
        url: "https://pages-technical.example.com/never-crawled",
      });

      await makePage({
        projectId: project.id,
        url: "https://pages-technical.example.com/slash",
        statusCode: 301,
      });
      await makePage({
        projectId: project.id,
        url: "https://pages-technical.example.com/slash/",
        statusCode: 200,
      });

      await mockSession(owner.id);
      const result = await callEndpoint<{
        pages: Array<{
          url: string;
          lifecycleState: string;
          cwvStatus: string | null;
          inSitemap: boolean;
          sitemapState: string;
        }>;
        summary: {
          existing: number;
          pending: number;
          redirected: number;
          virtual: number;
          httpStatusDistribution: Record<string, number>;
        };
      }>(handler, { params: { cuid: project.cuid } });

      const byUrl = Object.fromEntries(result.pages.map((p) => [p.url, p]));

      expect(byUrl["https://pages-technical.example.com/live"]).toEqual(
        expect.objectContaining({
          lifecycleState: "existing",
          cwvStatus: "good",
          inSitemap: false,
        }),
      );
      expect(byUrl["https://pages-technical.example.com/redirected"]).toEqual(
        expect.objectContaining({
          lifecycleState: "redirected",
          cwvStatus: null,
          inSitemap: false,
        }),
      );
      expect(byUrl["https://pages-technical.example.com/moved-listed"]).toEqual(
        expect.objectContaining({
          lifecycleState: "redirected",
          inSitemap: false,
          sitemapState: "redirect-target-listed",
        }),
      );
      expect(byUrl["https://pages-technical.example.com/redirected"]).toEqual(
        expect.objectContaining({ sitemapState: "missing" }),
      );
      expect(byUrl["https://pages-technical.example.com/rescued"]).toEqual(
        expect.objectContaining({
          lifecycleState: "existing",
          inSitemap: true,
        }),
      );
      expect(
        byUrl["https://pages-technical.example.com/never-crawled"],
      ).toEqual(
        expect.objectContaining({
          lifecycleState: "pending",
          inSitemap: false,
        }),
      );

      expect(
        byUrl["https://pages-technical.example.com/slash"],
      ).toBeUndefined();
      expect(byUrl["https://pages-technical.example.com/slash/"]).toEqual(
        expect.objectContaining({ lifecycleState: "existing" }),
      );

      expect(result.summary).toEqual({
        existing: 3,
        pending: 1,
        redirected: 2,
        virtual: 0,
        httpStatusDistribution: {
          "2xx": 2,
          "3xx": 2,
          "4xx": 1,
          "5xx": 0,
          unknown: 1,
        },
      });
    });
  });

  it("marks the pages the noindex and canonical rows of the actions count", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "pages-technical-flags" });
      const project = await makeProject({
        userId: owner.id,
        cuid: "char-project-pages-flags",
        rootUrl: "https://flags.example.com",
      });
      const property = await makeGscProperty({ projectId: project.id });
      const at = (path: string) => `https://flags.example.com${path}`;
      const noindex = { statusCode: 200, metaRobots: "noindex, follow" };
      await makePage({ projectId: project.id, url: at("/hit"), ...noindex });
      await makePage({ projectId: project.id, url: at("/quiet"), ...noindex });
      await makePage({
        projectId: project.id,
        url: at("/copy"),
        statusCode: 200,
        canonicalUrl: at("/original"),
      });
      for (const path of ["/hit", "/copy"]) {
        await makeDailyPage({
          propertyId: property.id,
          date: "2026-01-10",
          pageUrl: at(path),
          clicks: 3,
        });
      }
      await db.insert(recommendationRuns).values({
        projectId: project.id,
        computedAt: FIXED_NOW,
        windowStart: "2026-01-01",
        windowEnd: "2026-01-28",
      });

      await mockSession(owner.id);
      const result = (await callEndpoint(handler, {
        params: { cuid: project.cuid },
      })) as ProjectPagesTechnicalResult;

      const flags = Object.fromEntries(
        result.pages.map((page) => [
          new URL(page.url).pathname,
          [
            page.noindexWithClicks ?? false,
            page.canonicalElsewhereWithClicks ?? false,
          ],
        ]),
      );
      expect(flags).toEqual({
        "/copy": [false, true],
        "/hit": [true, false],
        "/quiet": [false, false],
      });
    });
  });

  it("shows the newest successful URL inspection of each page, not older than 90 days", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "pages-technical-owner-google" });
      const project = await makeProject({
        userId: owner.id,
        cuid: "char-project-pages-technical-google",
        rootUrl: "https://pages-google.example.com",
      });
      const inspected = await makePage({
        projectId: project.id,
        url: "https://pages-google.example.com/inspected",
        statusCode: 200,
      });
      const stale = await makePage({
        projectId: project.id,
        url: "https://pages-google.example.com/stale",
        statusCode: 200,
      });
      await makePage({
        projectId: project.id,
        url: "https://pages-google.example.com/never",
        statusCode: 200,
      });

      const day = 86_400_000;
      const at = (daysAgo: number) =>
        new Date(FIXED_NOW.getTime() - daysAgo * day);
      await db.insert(pageInspectionEvents).values([
        {
          pageId: inspected.id,
          projectId: project.id,
          capturedAt: at(20),
          verdict: "FAIL",
        },
        {
          pageId: inspected.id,
          projectId: project.id,
          capturedAt: at(3),
          verdict: "PASS",
        },
        // A failed attempt is newer, but it read nothing.
        {
          pageId: inspected.id,
          projectId: project.id,
          capturedAt: at(1),
          errorMessage: "Bad URL",
        },
        {
          pageId: stale.id,
          projectId: project.id,
          capturedAt: at(120),
          verdict: "PASS",
        },
      ]);

      await mockSession(owner.id);
      const result = await callEndpoint<{
        pages: Array<{
          url: string;
          googleVerdict: string | null;
          googleInspectedAt: string | null;
        }>;
      }>(handler, { params: { cuid: project.cuid } });
      const byUrl = Object.fromEntries(result.pages.map((p) => [p.url, p]));

      expect(byUrl["https://pages-google.example.com/inspected"]).toMatchObject(
        {
          googleVerdict: "PASS",
          googleInspectedAt: at(3).toISOString(),
        },
      );
      expect(byUrl["https://pages-google.example.com/stale"]).toMatchObject({
        googleVerdict: null,
        googleInspectedAt: null,
      });
      expect(byUrl["https://pages-google.example.com/never"]).toMatchObject({
        googleVerdict: null,
        googleInspectedAt: null,
      });
    });
  });

  it("returns 404 for a project owned by a different user", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "pages-technical-owner-2" });
      const other = await makeUser({ id: "pages-technical-intruder" });
      const project = await makeProject({
        userId: owner.id,
        cuid: "char-project-pages-technical-guarded",
      });

      await mockSession(other.id);

      await expect(
        callEndpoint(handler, { params: { cuid: project.cuid } }),
      ).rejects.toMatchObject({ statusCode: 404 });
    });
  });
  it("gives each page its clicks and what the crawl read", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "pages-technical-clicks" });
      const project = await makeProject({
        userId: owner.id,
        rootUrl: "https://clicks.example.com",
      });
      const property = await makeGscProperty({ projectId: project.id });
      const page = await makePage({
        projectId: project.id,
        url: "https://clicks.example.com/a",
        statusCode: 200,
      });
      await makePage({
        projectId: project.id,
        url: "https://clicks.example.com/b",
      });
      const day = (daysBack: number) =>
        new Date(FIXED_NOW.getTime() - daysBack * 86_400_000)
          .toISOString()
          .slice(0, 10);
      for (const [daysBack, clicks] of [
        [5, 7],
        [6, 4],
      ] as const) {
        await makeDailyPage({
          propertyId: property.id,
          date: day(daysBack),
          pageUrl: page.url,
          pageId: page.id,
          clicks,
          impressions: 20,
        });
      }

      await mockSession(owner.id);
      const result = await callEndpoint<ProjectPagesTechnicalResult>(handler, {
        params: { cuid: project.cuid },
      });
      const byUrl = Object.fromEntries(result.pages.map((p) => [p.url, p]));

      expect(byUrl["https://clicks.example.com/a"]).toMatchObject({
        clicks: 11,
        metaRobots: null,
        robotsBlocked: null,
        lastStatusCheckAt: null,
      });
      expect(byUrl["https://clicks.example.com/b"]).toMatchObject({
        clicks: 0,
      });
    });
  });
});
