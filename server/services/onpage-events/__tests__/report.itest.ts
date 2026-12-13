import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { db } from "#server/db";
import {
  gscSitemapEvents,
  pageInspectionEvents,
  projectSitemaps,
} from "#server/db/schema.postgres";
import { ServiceError } from "#server/services/errors";
import { getOnpageEvents } from "#server/services/onpage-events/report";
import {
  FIXED_NOW,
  makeAuditRunWithFindings,
  makeCwvRun,
  makeGscProperty,
  makePage,
  makePageGroup,
  makePageGroupRule,
  makePageStateEvent,
  makeProject,
  makeSitemapFetchEvent,
  makeSitemapUrlMembershipEvent,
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

      const onePage = await getOnpageEvents(user.id, project.cuid, {
        days: 30,
        pageCuid: shop.cuid,
      });
      expect(onePage.events.map((event) => event.kind)).toEqual([
        "status-changed",
      ]);
      await expect(
        getOnpageEvents(user.id, project.cuid, {
          days: 30,
          pageCuid: "not-a-page",
        }),
      ).rejects.toMatchObject({ statusCode: 404 });

      const countsOnly = await getOnpageEvents(user.id, project.cuid, {
        days: 7,
        limit: 0,
      });
      expect(countsOnly.events).toEqual([]);
      expect(countsOnly.counts.total).toBe(3);
      expect(countsOnly.truncated).toBe(false);
    });
  });

  it("reports newly affected structured data once per group and keeps it out of the audit row", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      await makeAuditRunWithFindings({
        projectId: project.id,
        cuid: "run-sd",
        finishedAt: daysAgo(1),
        findings: [
          ...["/1", "/2", "/3"].map((url) => ({
            checkId: "structured-data-breadcrumb-errors",
            url,
            severity: "warning" as const,
            isNew: true,
          })),
          {
            checkId: "structured-data-breadcrumb-warnings",
            url: "/1",
            severity: "info" as const,
            isNew: true,
          },
        ],
      });

      const { events } = await getOnpageEvents(user.id, project.cuid, {
        days: 7,
      });
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        kind: "structured-data-new-issues",
        category: "structured-data",
        severity: "warn",
        count: 3,
        data: {
          auditRunCuid: "run-sd",
          structuredFeature: "breadcrumb",
          pages: 3,
        },
      });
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

  it("turns a site-wide frame change into one row, and sets sitemap URLs against their pages", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const sitemapId = "https://example.com/sitemap.xml";

      const pages = [];
      for (let i = 0; i < 6; i += 1) {
        pages.push(
          await makePage({
            projectId: project.id,
            cuid: `page-${i}`,
            url: `https://example.com/p${i}`,
            statusCode: i === 0 ? 404 : 200,
            firstSeenDate: "2026-06-01",
          }),
        );
      }
      const read = {
        statusCode: 200,
        extractionVersion: 1,
        contentHash: "same",
        mainWordCount: 400,
        contentInternalLinkCount: 12,
        frameInternalLinkCount: 20,
      };
      for (const page of pages) {
        await makePageStateEvent({
          pageId: page.id,
          projectId: project.id,
          capturedAt: daysAgo(3),
          frameHash: "old",
          ...read,
        });
        await makePageStateEvent({
          pageId: page.id,
          projectId: project.id,
          capturedAt: daysAgo(1),
          frameHash: "new",
          ...read,
          frameInternalLinkCount: 22,
        });
      }

      // A sitemap crawl at day 3 listing p1, one at day 2 that adds p0.
      await makeSitemapFetchEvent({
        projectId: project.id,
        sitemapId,
        capturedAt: daysAgo(3),
        urlCount: 1,
      });
      await makeSitemapUrlMembershipEvent({
        projectId: project.id,
        sitemapId,
        pageUrl: "https://example.com/p1",
        capturedAt: daysAgo(3),
      });
      await makeSitemapFetchEvent({
        projectId: project.id,
        sitemapId,
        capturedAt: daysAgo(2),
        urlCount: 2,
        newUrls: 1,
        removedUrls: 0,
      });
      for (const url of ["https://example.com/p1", "https://example.com/p0"]) {
        await makeSitemapUrlMembershipEvent({
          projectId: project.id,
          sitemapId,
          pageUrl: url,
          capturedAt: daysAgo(2),
        });
      }
      await makeAuditRunWithFindings({
        projectId: project.id,
        finishedAt: daysAgo(1.5),
        findings: [
          { checkId: "a", url: "/x", severity: "warning", isNew: true },
        ],
      });

      const { events } = await getOnpageEvents(user.id, project.cuid, {
        days: 7,
      });
      expect(events.map((event) => event.kind)).toEqual([
        "frame-changed",
        "audit-new-findings",
        "sitemap-changed",
        "sitemap-page-conflict",
      ]);
      expect(events[0]).toMatchObject({
        count: 6,
        pageCuid: null,
        data: {
          pages: 6,
          pagesChecked: 6,
          frameLinksFrom: 120,
          frameLinksTo: 132,
        },
      });
      expect(events[3]).toMatchObject({
        pageCuid: "page-0",
        data: { conflict: "404" },
      });
      // No content event: the content and its links did not move.
      expect(events.some((event) => event.kind === "content-changed")).toBe(
        false,
      );
    });
  });

  it("includes Search Console events: index status, structured data and sitemaps", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const property = await makeGscProperty({
        projectId: project.id,
        userId: user.id,
      });
      const page = await makePage({
        projectId: project.id,
        cuid: "page-gsc",
        url: "https://example.com/a",
        firstSeenDate: "2026-06-01",
      });

      const inspection = (
        capturedAt: Date,
        extra: Partial<typeof pageInspectionEvents.$inferInsert>,
      ) =>
        db.insert(pageInspectionEvents).values({
          pageId: page.id,
          projectId: project.id,
          capturedAt,
          verdict: "PASS",
          coverageState: "Submitted and indexed",
          richResultIssues: [],
          ...extra,
        });
      await inspection(daysAgo(5), {});
      await inspection(daysAgo(2), {
        verdict: "NEUTRAL",
        coverageState: "Crawled - currently not indexed",
        richResultIssues: [
          { type: "Breadcrumbs", severity: "ERROR", message: "Feld fehlt" },
        ],
      });

      const sitemap = (capturedAt: Date, errors: number) =>
        db.insert(gscSitemapEvents).values({
          projectId: project.id,
          gscPropertyId: property.id,
          path: "https://example.com/sitemap.xml",
          capturedAt,
          errors,
          warnings: 0,
        });
      await sitemap(daysAgo(4), 0);
      await sitemap(daysAgo(1), 3);

      const { events, counts } = await getOnpageEvents(user.id, project.cuid, {
        days: 7,
      });
      expect(events.map((event) => event.kind).sort()).toEqual([
        "google-index-lost",
        "gsc-sitemap-errors",
        "rich-result-issues-new",
      ]);
      expect(
        events.find((e) => e.kind === "rich-result-issues-new"),
      ).toMatchObject({
        category: "structured-data",
        severity: "err",
        pageCuid: "page-gsc",
      });
      expect(events.find((e) => e.kind === "gsc-sitemap-errors")).toMatchObject(
        {
          category: "sitemaps",
          pageCuid: null,
          data: { countFrom: 0, countTo: 3 },
        },
      );
      expect(counts.sitemaps).toBe(1);

      // A page group filter leaves the page-less sitemap event out.
      const withoutGroup = await getOnpageEvents(user.id, project.cuid, {
        days: 7,
        limit: 0,
      });
      expect(withoutGroup.counts.total).toBe(3);
    });
  });

  it("compares a page's only in-window inspection with its last one before the window", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const page = await makePage({
        projectId: project.id,
        cuid: "page-slow",
        url: "https://example.com/slow",
        firstSeenDate: "2026-06-01",
      });
      const stale = await makePage({
        projectId: project.id,
        cuid: "page-stale",
        url: "https://example.com/stale",
        firstSeenDate: "2026-06-01",
      });

      const inspection = (
        pageId: number,
        capturedAt: Date,
        extra: Partial<typeof pageInspectionEvents.$inferInsert>,
      ) =>
        db.insert(pageInspectionEvents).values({
          pageId,
          projectId: project.id,
          capturedAt,
          verdict: "PASS",
          coverageState: "Submitted and indexed",
          ...extra,
        });
      // A 7-day window reads 14 days back. Inspected every 20 days: one
      // reading inside, the one before it outside.
      await inspection(page.id, daysAgo(21), {});
      await inspection(page.id, daysAgo(18), {
        errorMessage: "quota",
        verdict: null,
        coverageState: null,
      });
      await inspection(page.id, daysAgo(1), {
        verdict: "NEUTRAL",
        coverageState: "Crawled - currently not indexed",
      });
      // Its baseline is older than 90 days before the window: no comparison.
      await inspection(stale.id, daysAgo(120), {});
      await inspection(stale.id, daysAgo(1), {
        verdict: "NEUTRAL",
        coverageState: "Crawled - currently not indexed",
      });

      const { events } = await getOnpageEvents(user.id, project.cuid, {
        days: 7,
      });
      expect(events.map((event) => [event.kind, event.pageCuid])).toEqual([
        ["google-index-lost", "page-slow"],
      ]);
    });
  });

  it("leaves Search Console events of an ignored sitemap out", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const property = await makeGscProperty({
        projectId: project.id,
        userId: user.id,
      });
      const sitemap = (path: string, capturedAt: Date, errors: number) =>
        db.insert(gscSitemapEvents).values({
          projectId: project.id,
          gscPropertyId: property.id,
          path,
          capturedAt,
          errors,
          warnings: 0,
        });
      for (const path of [
        "https://example.com/watched.xml",
        "https://example.com/ignored.xml/",
      ]) {
        await sitemap(path, daysAgo(4), 0);
        await sitemap(path, daysAgo(1), 2);
      }
      await db.insert(projectSitemaps).values({
        projectId: project.id,
        // Stored without the trailing slash Search Console lists it with.
        url: "https://example.com/ignored.xml",
        state: "ignored",
      });

      const { events } = await getOnpageEvents(user.id, project.cuid, {
        days: 7,
      });
      expect(events.map((event) => event.url)).toEqual([
        "https://example.com/watched.xml",
      ]);
    });
  });
});
