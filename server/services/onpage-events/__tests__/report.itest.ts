import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { ServiceError } from "#server/services/errors";
import { getOnpageEvents } from "#server/services/onpage-events/report";
import {
  FIXED_NOW,
  makeCwvRun,
  makePage,
  makePageGroup,
  makePageGroupRule,
  makePageStateEvent,
  makeProject,
  makeSitemapFetchEvent,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

beforeEach(() => {
  vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
});

const daysAgo = (days: number) =>
  new Date(FIXED_NOW.getTime() - days * 86_400_000);

describeIntegration("getOnpageEvents", () => {
  it("derives events from the history, counts both periods and filters by page group", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const blog = await makePage({
        projectId: project.id,
        cuid: "page-blog",
        url: "https://example.com/blog/a",
        firstSeenDate: "2026-06-01",
      });
      const shop = await makePage({
        projectId: project.id,
        cuid: "page-shop",
        url: "https://example.com/shop/b",
        firstSeenDate: "2026-06-01",
      });

      for (const page of [blog, shop]) {
        await makePageStateEvent({
          pageId: page.id,
          projectId: project.id,
          capturedAt: daysAgo(10),
          statusCode: 200,
        });
      }
      // In the period: the blog page breaks. Before it: the shop page broke.
      await makePageStateEvent({
        pageId: blog.id,
        projectId: project.id,
        capturedAt: daysAgo(2),
        statusCode: 404,
      });
      await makePageStateEvent({
        pageId: shop.id,
        projectId: project.id,
        capturedAt: daysAgo(9),
        statusCode: 503,
      });
      await makeCwvRun({
        pageId: blog.id,
        projectId: project.id,
        capturedAt: daysAgo(20),
        lcp: 2.1,
      });
      await makeCwvRun({
        pageId: blog.id,
        projectId: project.id,
        capturedAt: daysAgo(1.5),
        lcp: 4.3,
      });
      await makeSitemapFetchEvent({
        projectId: project.id,
        sitemapId: "https://example.com/sitemap.xml",
        capturedAt: daysAgo(4),
        urlCount: 10,
      });
      await makeSitemapFetchEvent({
        projectId: project.id,
        sitemapId: "https://example.com/sitemap.xml",
        capturedAt: daysAgo(1),
        urlCount: 12,
        newUrls: 2,
        removedUrls: 0,
      });

      const week = await getOnpageEvents(user.id, project.cuid, { days: 7 });

      expect(week.events.map((event) => event.kind)).toEqual([
        "sitemap-changed",
        "cwv-worse",
        "status-changed",
      ]);
      expect(week.counts).toMatchObject({
        total: 3,
        err: 1,
        warn: 1,
        info: 1,
        pages: 1,
        sitemaps: 1,
      });
      // The shop page's outage lies in the 7 days before.
      expect(week.previousCounts).toMatchObject({ total: 1, err: 1, pages: 1 });
      expect(week.earliestDataDate).toBe("2026-06-01");
      expect(week.truncated).toBe(false);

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

      const filtered = await getOnpageEvents(user.id, project.cuid, {
        days: 7,
        groupCuid: group.cuid,
      });
      expect(filtered.groups).toEqual([{ cuid: group.cuid, name: "Blog" }]);
      expect(filtered.events.map((event) => event.kind)).toEqual([
        "cwv-worse",
        "status-changed",
      ]);
      expect(filtered.previousCounts.total).toBe(0);

      const countsOnly = await getOnpageEvents(user.id, project.cuid, {
        days: 7,
        limit: 0,
      });
      expect(countsOnly.events).toEqual([]);
      expect(countsOnly.counts.total).toBe(3);
      expect(countsOnly.truncated).toBe(false);
    });
  });

  it("refuses another user's project and an unknown page group", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser();
      const stranger = await makeUser();
      const project = await makeProject({ userId: owner.id });

      await expect(
        getOnpageEvents(stranger.id, project.cuid, { days: 7 }),
      ).rejects.toMatchObject({ statusCode: 404 });
      await expect(
        getOnpageEvents(owner.id, project.cuid, {
          days: 7,
          groupCuid: "missing",
        }),
      ).rejects.toBeInstanceOf(ServiceError);
    });
  });
});
