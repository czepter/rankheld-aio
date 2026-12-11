import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { db } from "#server/db";
import {
  gscConnections,
  gscSitemapEvents,
  pageInspectionEvents,
  pages as pagesTable,
} from "#server/db/schema.postgres";
import * as gscSitemapEventRepo from "#server/repositories/gsc-sitemap-event.repo";
import { SearchConsoleApiError } from "#server/services/gsc/search-console-api";
import { runGscSiteHealth } from "#server/services/gsc/site-health";
import {
  FIXED_NOW,
  makeDailyPage,
  makeGscProperty,
  makePage,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

beforeEach(() => {
  vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
});

const reading = (extra: Record<string, unknown> = {}) => ({
  verdict: "PASS",
  coverageState: "Submitted and indexed",
  indexingState: "INDEXING_ALLOWED",
  robotsTxtState: "ALLOWED",
  pageFetchState: "SUCCESSFUL",
  googleCanonical: null,
  userCanonical: null,
  lastCrawlTime: null,
  crawledAs: "MOBILE",
  richResultsVerdict: null,
  richResultIssues: null,
  ...extra,
});

const sitemap = (extra: Record<string, unknown> = {}) => ({
  path: "https://example.com/sitemap.xml",
  lastSubmitted: new Date("2026-10-01T00:00:00Z"),
  lastDownloaded: new Date("2026-11-01T00:00:00Z"),
  isPending: false,
  isSitemapsIndex: false,
  errors: 1,
  warnings: 0,
  submittedUrls: 12,
  ...extra,
});

async function setup(urls: string[]) {
  const user = await makeUser();
  const project = await makeProject({ userId: user.id });
  const property = await makeGscProperty({
    projectId: project.id,
    userId: user.id,
    propertyUrl: "sc-domain:example.com",
  });
  const pages = [];
  for (const url of urls) {
    pages.push(await makePage({ projectId: project.id, url, statusCode: 200 }));
  }
  return { project, property, pages };
}

const deps = (client: {
  inspectUrl: ReturnType<typeof vi.fn>;
  listSitemaps: ReturnType<typeof vi.fn>;
}) => ({
  createClient: async () => client,
  sleep: vi.fn(async () => undefined),
  // The quota buckets are covered by url-inspection.itest.ts.
  takeToken: vi.fn(async () => ({ ok: true as const })),
  drainQuota: vi.fn(async () => undefined),
});

describeIntegration("runGscSiteHealth", () => {
  it("writes the sitemaps and one inspection per due page, most impressions first", async () => {
    await withCleanDb(async () => {
      const { property, pages } = await setup([
        "https://example.com/a",
        "https://example.com/b",
        "https://other.org/c",
        "https://example.com/gone",
      ]);
      // A page that 404s is not worth an inspection.
      await db
        .update(pagesTable)
        .set({ statusCode: 404 })
        .where(eq(pagesTable.url, "https://example.com/gone"));
      await makeDailyPage({
        propertyId: property.id,
        date: "2026-06-20",
        pageUrl: "https://example.com/b",
        pageId: pages[1]!.id,
        impressions: 50,
      });

      const client = {
        listSitemaps: vi.fn(async () => [sitemap()]),
        inspectUrl: vi.fn(async () => reading()),
      };
      const dependencies = deps(client);
      const result = await runGscSiteHealth(property.id, dependencies);

      expect(result).toMatchObject({
        status: "done",
        sitemaps: 1,
        inspected: 2,
        failed: 0,
        due: 2,
      });
      expect(client.inspectUrl.mock.calls.map((call) => call[0])).toEqual([
        "https://example.com/b",
        "https://example.com/a",
      ]);
      expect(client.inspectUrl).toHaveBeenCalledWith(
        "https://example.com/a",
        "sc-domain:example.com",
      );
      // Spaced: one pause between the two calls.
      expect(dependencies.sleep).toHaveBeenCalledTimes(1);
      expect(dependencies.sleep).toHaveBeenCalledWith(150);

      const rows = await db.select().from(pageInspectionEvents);
      expect(rows).toHaveLength(2);
      expect(rows.every((row) => row.verdict === "PASS")).toBe(true);
      const sitemaps = await db.select().from(gscSitemapEvents);
      expect(sitemaps).toHaveLength(1);
      expect(sitemaps[0]).toMatchObject({ errors: 1, submittedUrls: 12 });

      // A second run the same day finds nothing due.
      const again = await runGscSiteHealth(property.id, deps(client));
      expect(again).toMatchObject({ status: "done", inspected: 0, due: 0 });
      expect(client.inspectUrl).toHaveBeenCalledTimes(2);
    });
  });

  it("stops quietly on quota and keeps what was done", async () => {
    await withCleanDb(async () => {
      const { property } = await setup([
        "https://example.com/a",
        "https://example.com/b",
        "https://example.com/c",
      ]);
      const client = {
        listSitemaps: vi.fn(async () => []),
        inspectUrl: vi
          .fn()
          .mockResolvedValueOnce(reading())
          .mockRejectedValue(
            new SearchConsoleApiError("Quota exceeded", "QUOTA", 429),
          ),
      };

      const result = await runGscSiteHealth(property.id, deps(client));
      expect(result).toMatchObject({
        status: "quota",
        inspected: 1,
        failed: 0,
      });
      expect(client.inspectUrl).toHaveBeenCalledTimes(2);
      expect(await db.select().from(pageInspectionEvents)).toHaveLength(1);
    });
  });

  it("stops on an auth error without writing a row for it", async () => {
    await withCleanDb(async () => {
      const { property } = await setup(["https://example.com/a"]);
      const client = {
        listSitemaps: vi.fn(async () => []),
        inspectUrl: vi.fn(async () => {
          throw new SearchConsoleApiError("expired", "AUTH", 401);
        }),
      };

      const result = await runGscSiteHealth(property.id, deps(client));
      expect(result.status).toBe("auth");
      expect(await db.select().from(pageInspectionEvents)).toHaveLength(0);
    });
  });

  it("records a per-URL error as a row and carries on", async () => {
    await withCleanDb(async () => {
      const { property } = await setup([
        "https://example.com/a",
        "https://example.com/b",
      ]);
      const client = {
        listSitemaps: vi.fn(async () => []),
        inspectUrl: vi
          .fn()
          .mockRejectedValueOnce(
            new SearchConsoleApiError("URL not in property", "REQUEST", 403),
          )
          .mockResolvedValueOnce(reading()),
      };

      const result = await runGscSiteHealth(property.id, deps(client));
      expect(result).toMatchObject({ status: "done", inspected: 1, failed: 1 });
      const rows = await db.select().from(pageInspectionEvents);
      expect(rows.map((row) => row.errorMessage)).toEqual(
        expect.arrayContaining([null, "URL not in property"]),
      );
      expect(rows).toHaveLength(2);
    });
  });

  it("gives up on a property that rejects every call", async () => {
    await withCleanDb(async () => {
      const urls = Array.from(
        { length: 15 },
        (_, index) => `https://example.com/p${index}`,
      );
      const { property } = await setup(urls);
      const client = {
        listSitemaps: vi.fn(async () => []),
        inspectUrl: vi.fn(async () => {
          throw new SearchConsoleApiError("no access", "REQUEST", 403);
        }),
      };

      const result = await runGscSiteHealth(property.id, deps(client));
      expect(result).toMatchObject({ status: "errors", failed: 10 });
      expect(client.inspectUrl).toHaveBeenCalledTimes(10);
    });
  });

  it("still inspects when the sitemaps list fails, and skips reauth connections", async () => {
    await withCleanDb(async () => {
      const { property } = await setup(["https://example.com/a"]);
      const client = {
        listSitemaps: vi.fn(async () => {
          throw new SearchConsoleApiError("sitemaps down", "REQUEST", 500);
        }),
        inspectUrl: vi.fn(async () => reading()),
      };

      const result = await runGscSiteHealth(property.id, deps(client));
      expect(result).toMatchObject({
        status: "done",
        sitemaps: 0,
        sitemapsError: "sitemaps down",
        inspected: 1,
      });

      await db.update(gscConnections).set({ reauthRequiredAt: new Date() });
      expect(await runGscSiteHealth(property.id, deps(client))).toEqual({
        status: "skipped",
        reason: "reauth_required",
      });
    });
  });

  it("stops on a lost permission without writing per-URL error rows", async () => {
    await withCleanDb(async () => {
      const { property } = await setup([
        "https://example.com/a",
        "https://example.com/b",
      ]);
      const client = {
        listSitemaps: vi.fn(async () => []),
        inspectUrl: vi.fn(async () => {
          throw new SearchConsoleApiError(
            "User does not have sufficient permission",
            "PERMISSION",
            403,
          );
        }),
      };

      const result = await runGscSiteHealth(property.id, deps(client));
      expect(result).toMatchObject({
        status: "permission",
        failed: 0,
        message: "User does not have sufficient permission",
      });
      expect(client.inspectUrl).toHaveBeenCalledTimes(1);
      expect(await db.select().from(pageInspectionEvents)).toHaveLength(0);
    });
  });

  it("stops on a lost permission while listing the sitemaps", async () => {
    await withCleanDb(async () => {
      const { property } = await setup(["https://example.com/a"]);
      const client = {
        listSitemaps: vi.fn(async () => {
          throw new SearchConsoleApiError("forbidden", "PERMISSION", 403);
        }),
        inspectUrl: vi.fn(async () => reading()),
      };

      const result = await runGscSiteHealth(property.id, deps(client));
      expect(result.status).toBe("permission");
      expect(client.inspectUrl).not.toHaveBeenCalled();
    });
  });

  it("records an empty listing, so the previous listing stops showing", async () => {
    await withCleanDb(async () => {
      const { project, property } = await setup(["https://example.com/a"]);
      const client = {
        listSitemaps: vi.fn(async () => []),
        inspectUrl: vi.fn(async () => reading()),
      };

      await db.insert(gscSitemapEvents).values({
        projectId: project.id,
        gscPropertyId: property.id,
        path: "https://example.com/sitemap.xml",
        capturedAt: new Date(FIXED_NOW.getTime() - 86_400_000),
      });
      await runGscSiteHealth(property.id, deps(client));

      const latest = await gscSitemapEventRepo.listLatestListing(
        project.id,
        new Date(FIXED_NOW.getTime() - 14 * 86_400_000),
      );
      expect(latest.map((row) => row.path)).toEqual([
        gscSitemapEventRepo.EMPTY_LISTING_PATH,
      ]);
      // The marker is never read as a sitemap by the event derivation.
      const since = await gscSitemapEventRepo.listSince(
        project.id,
        new Date(FIXED_NOW.getTime() - 14 * 86_400_000),
      );
      expect(since.map((row) => row.path)).toEqual([
        "https://example.com/sitemap.xml",
      ]);
    });
  });
});
