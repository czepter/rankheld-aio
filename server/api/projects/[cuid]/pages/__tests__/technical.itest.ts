import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import {
  makeCwvRun,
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
});
