import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { db } from "#server/db";
import {
  gscConnections,
  pageInspectionEvents,
} from "#server/db/schema.postgres";
import { getRedis } from "#server/infra/redis";
import { dayKey, minuteKey } from "#server/services/gsc/inspection-quota";
import { SearchConsoleApiError } from "#server/services/gsc/search-console-api";
import { runGscSiteHealth } from "#server/services/gsc/site-health";
import {
  inspectUrls,
  listUrlInspections,
  setUrlInspectionRecheck,
  getUrlInspectionQuota,
} from "#server/services/gsc/url-inspection";
import {
  FIXED_NOW,
  makeGscProperty,
  makePage,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import { getRateLimiter } from "#server/utils/rate-limiter";

beforeEach(async () => {
  vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });
  // The buckets live in Redis and outlast a database reset.
  const redis = getRedis();
  const keys = await redis.keys("gsc:rate-limit:inspect:*");
  if (keys.length > 0) await redis.del(...keys);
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
  googleCanonical: "https://example.com/a",
  userCanonical: "https://example.com/a",
  lastCrawlTime: new Date("2026-07-01T00:00:00Z"),
  crawledAs: "MOBILE",
  richResultsVerdict: null,
  richResultIssues: null,
  referringSitemaps: ["https://example.com/sitemap.xml"],
  referringUrls: [],
  mobileUsability: null,
  inspectionLink: "https://search.google.com/search-console/inspect?x=1",
  raw: { indexStatusResult: { verdict: "PASS" } },
  ...extra,
});

/** What `setup` connects unless told otherwise. */
const PROPERTY_URL = "sc-domain:example.com";

async function setup(
  options: {
    propertyUrl?: string;
    propertyType?: string;
    urls?: string[];
  } = {},
) {
  const user = await makeUser();
  const project = await makeProject({ userId: user.id });
  const property = await makeGscProperty({
    projectId: project.id,
    userId: user.id,
    propertyUrl: options.propertyUrl ?? PROPERTY_URL,
    propertyType: options.propertyType ?? "domain",
  });
  const pages = [];
  for (const url of options.urls ?? ["https://example.com/a"]) {
    pages.push(await makePage({ projectId: project.id, url, statusCode: 200 }));
  }
  return { user, project, property, pages };
}

const fakeClient = (answers: Array<ReturnType<typeof reading> | Error>) => {
  const inspectUrl = vi.fn(async () => {
    const next = answers.length > 1 ? answers.shift()! : answers[0]!;
    if (next instanceof Error) throw next;
    return next;
  });
  return { inspectUrl, listSitemaps: vi.fn() };
};

const deps = (client: ReturnType<typeof fakeClient>) => ({
  createClient: async () => client,
  notifyAuthExpired: vi.fn(async () => ({ status: "sent" as const })),
});

describeIntegration("inspectUrls", () => {
  it("inspects a page, stores one row with source user and maps every field", async () => {
    await withCleanDb(async () => {
      const { user, project, pages } = await setup();
      const client = fakeClient([
        reading({
          richResultsVerdict: "PARTIAL",
          richResultIssues: [
            { type: "FAQ", severity: "WARNING", message: "m" },
          ],
          mobileUsability: { verdict: "PASS" },
        }),
      ]);

      const { results } = await inspectUrls(
        user.id,
        project.cuid,
        { pageIds: [pages[0]!.cuid], source: "user" },
        deps(client),
      );

      expect(client.inspectUrl).toHaveBeenCalledWith(
        "https://example.com/a",
        "sc-domain:example.com",
        "en-US",
      );
      expect(results).toHaveLength(1);
      expect(results[0]).toMatchObject({
        pageId: pages[0]!.cuid,
        url: "https://example.com/a",
        status: "ok",
        inspection: {
          source: "user",
          verdict: "PASS",
          coverageState: "Submitted and indexed",
          indexingState: "INDEXING_ALLOWED",
          robotsTxtState: "ALLOWED",
          pageFetchState: "SUCCESSFUL",
          crawledAs: "MOBILE",
          lastCrawlAt: "2026-07-01T00:00:00.000Z",
          googleCanonical: "https://example.com/a",
          userCanonical: "https://example.com/a",
          referringSitemaps: ["https://example.com/sitemap.xml"],
          mobileUsability: { verdict: "PASS" },
          inspectionLink:
            "https://search.google.com/search-console/inspect?x=1",
          richResults: {
            verdict: "PARTIAL",
            byType: [{ type: "FAQ", errors: 0, warnings: 1 }],
          },
          changedFields: [],
        },
      });

      const rows = await db.select().from(pageInspectionEvents);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        source: "user",
        requestedBy: user.id,
        raw: { indexStatusResult: { verdict: "PASS" } },
        changedFields: [],
      });
    });
  });

  it("records what changed against the previous inspection, and not a new crawl time", async () => {
    await withCleanDb(async () => {
      const { user, project, pages } = await setup();
      const client = fakeClient([
        reading(),
        reading({
          coverageState: "Crawled - currently not indexed",
          verdict: "NEUTRAL",
        }),
        reading({
          coverageState: "Crawled - currently not indexed",
          verdict: "NEUTRAL",
          lastCrawlTime: new Date("2026-07-05T00:00:00Z"),
        }),
      ]);
      const input = { pageIds: [pages[0]!.cuid], source: "user" as const };
      for (let i = 0; i < 3; i += 1) {
        vi.setSystemTime(new Date(FIXED_NOW.getTime() + i * 60_000));
        await inspectUrls(user.id, project.cuid, input, deps(client));
      }

      const history = await listUrlInspections(user.id, project.cuid, {
        pageId: pages[0]!.cuid,
      });
      // Newest first: a new crawl time alone changed nothing.
      expect(history.items.map((item) => item.changedFields)).toEqual([
        [],
        ["verdict", "coverage_state"],
        [],
      ]);
      expect(history.items[1]).toMatchObject({
        verdict: "NEUTRAL",
        changedFields: ["verdict", "coverage_state"],
      });
    });
  });

  it("refuses addresses outside the property without asking Google", async () => {
    await withCleanDb(async () => {
      const domain = await setup();
      const client = fakeClient([reading()]);
      const outside = await inspectUrls(
        domain.user.id,
        domain.project.cuid,
        {
          urls: ["https://other.example/", "https://shop.example.com/a"],
          source: "user",
        },
        deps(client),
      );
      expect(outside.results[0]).toMatchObject({
        status: "outside_property",
        url: "https://other.example/",
      });
      // Inside the domain property, but not a page of the project.
      expect(outside.results[1]).toMatchObject({ status: "unknown_page" });
      expect(client.inspectUrl).not.toHaveBeenCalled();
    });

    await withCleanDb(async () => {
      const prefix = await setup({
        propertyUrl: "https://example.com/shop/",
        propertyType: "url-prefix",
        urls: ["https://example.com/shop/x", "https://example.com/blog/x"],
      });
      const client = fakeClient([reading()]);
      const { results } = await inspectUrls(
        prefix.user.id,
        prefix.project.cuid,
        {
          pageIds: prefix.pages.map((page) => page.cuid),
          source: "user",
        },
        deps(client),
      );
      expect(results.map((result) => result.status)).toEqual([
        "ok",
        "outside_property",
      ]);
      expect(client.inspectUrl).toHaveBeenCalledTimes(1);
    });
  });

  it("resolves an address to the page spelled with or without a slash", async () => {
    await withCleanDb(async () => {
      const { user, project } = await setup({
        urls: ["https://example.com/with-slash/"],
      });
      const client = fakeClient([reading()]);
      const { results } = await inspectUrls(
        user.id,
        project.cuid,
        { urls: ["https://example.com/with-slash"], source: "mcp" },
        deps(client),
      );
      expect(results[0]).toMatchObject({
        status: "ok",
        url: "https://example.com/with-slash/",
        inspection: { source: "mcp" },
      });
    });
  });

  it("rejects 11 targets with 400 and runs 10 with one refusal", async () => {
    await withCleanDb(async () => {
      const urls = Array.from(
        { length: 11 },
        (_, i) => `https://example.com/p${i}`,
      );
      const { user, project, pages } = await setup({ urls });
      const client = fakeClient([reading()]);

      await expect(
        inspectUrls(
          user.id,
          project.cuid,
          { pageIds: pages.map((page) => page.cuid), source: "user" },
          deps(client),
        ),
      ).rejects.toMatchObject({ statusCode: 400 });
      await expect(
        inspectUrls(user.id, project.cuid, { source: "user" }, deps(client)),
      ).rejects.toMatchObject({ statusCode: 400 });
      expect(client.inspectUrl).not.toHaveBeenCalled();

      const { results } = await inspectUrls(
        user.id,
        project.cuid,
        {
          pageIds: pages.slice(0, 9).map((page) => page.cuid),
          urls: ["https://other.example/"],
          source: "user",
        },
        deps(client),
      );
      expect(results.filter((r) => r.status === "ok")).toHaveLength(9);
      expect(
        results.filter((r) => r.status === "outside_property"),
      ).toHaveLength(1);
    });
  });

  it("answers 404 for a page of another project or user, before anything is spent", async () => {
    await withCleanDb(async () => {
      const mine = await setup();
      const other = await setup({ urls: ["https://example.com/theirs"] });
      const client = fakeClient([reading()]);

      await expect(
        inspectUrls(
          mine.user.id,
          mine.project.cuid,
          { pageIds: [other.pages[0]!.cuid], source: "user" },
          deps(client),
        ),
      ).rejects.toMatchObject({ statusCode: 404 });
      await expect(
        inspectUrls(
          mine.user.id,
          other.project.cuid,
          { pageIds: [other.pages[0]!.cuid], source: "user" },
          deps(client),
        ),
      ).rejects.toMatchObject({ statusCode: 404 });
      await expect(
        listUrlInspections(mine.user.id, mine.project.cuid, {
          pageId: other.pages[0]!.cuid,
        }),
      ).rejects.toMatchObject({ statusCode: 404 });
      expect(client.inspectUrl).not.toHaveBeenCalled();
    });
  });

  it("answers 409 gsc_not_connected for a project without a property", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const page = await makePage({
        projectId: project.id,
        url: "https://example.com/a",
      });
      await expect(
        inspectUrls(user.id, project.cuid, {
          pageIds: [page.cuid],
          source: "user",
        }),
      ).rejects.toMatchObject({
        statusCode: 409,
        data: { code: "gsc_not_connected" },
      });
    });
  });

  describe("quota", () => {
    it("answers quota_exceeded with the day bucket at 0 and makes no call", async () => {
      await withCleanDb(async () => {
        const { user, project } = await setup({
          urls: ["https://example.com/a", "https://example.com/b"],
        });
        const limiter = await getRateLimiter();
        await limiter.drain(dayKey(PROPERTY_URL), 86_400);

        const client = fakeClient([reading()]);
        const { results } = await inspectUrls(
          user.id,
          project.cuid,
          {
            urls: ["https://example.com/a", "https://example.com/b"],
            source: "user",
          },
          deps(client),
        );
        expect(results.map((r) => r.status)).toEqual([
          "quota_exceeded",
          "quota_exceeded",
        ]);
        expect(results[0]).toMatchObject({
          messageKey: "urlInspection.quotaDay",
        });
        expect(client.inspectUrl).not.toHaveBeenCalled();
        expect(await db.select().from(pageInspectionEvents)).toHaveLength(0);
      });
    });

    it("treats Google's 429 as the quota message and drains the day bucket", async () => {
      await withCleanDb(async () => {
        const { user, project, property } = await setup({
          urls: ["https://example.com/a", "https://example.com/b"],
        });
        const client = fakeClient([
          new SearchConsoleApiError("Quota exceeded", "QUOTA", 429),
        ]);
        const { results } = await inspectUrls(
          user.id,
          project.cuid,
          {
            urls: ["https://example.com/a", "https://example.com/b"],
            source: "user",
          },
          deps(client),
        );
        expect(results.map((r) => r.status)).toEqual([
          "quota_exceeded",
          "quota_exceeded",
        ]);
        expect(results[0]!.messageKey).toBe("urlInspection.quotaDay");
        // The second target did not reach Google.
        expect(client.inspectUrl).toHaveBeenCalledTimes(1);

        const quota = await getUrlInspectionQuota(user.id, project.cuid);
        expect(quota.dayRemaining).toBe(0);
        expect(quota.minuteRemaining).toBeGreaterThan(0);
        expect(property.id).toBeGreaterThan(0);
      });
    });

    it("shares one bucket between projects that use the same property", async () => {
      await withCleanDb(async () => {
        const first = await setup({ urls: ["https://example.com/a"] });
        const secondProject = await makeProject({ userId: first.user.id });
        await makeGscProperty({
          projectId: secondProject.id,
          userId: first.user.id,
          propertyUrl: PROPERTY_URL,
          propertyType: "domain",
        });
        const secondPage = await makePage({
          projectId: secondProject.id,
          url: "https://example.com/b",
          statusCode: 200,
        });

        const client = fakeClient([reading()]);
        await inspectUrls(
          first.user.id,
          first.project.cuid,
          { urls: ["https://example.com/a"], source: "user" },
          deps(client),
        );
        await inspectUrls(
          first.user.id,
          secondProject.cuid,
          { pageIds: [secondPage.cuid], source: "user" },
          deps(client),
        );

        const one = await getUrlInspectionQuota(
          first.user.id,
          first.project.cuid,
        );
        const two = await getUrlInspectionQuota(
          first.user.id,
          secondProject.cuid,
        );
        expect(one.dayRemaining).toBe(1998);
        expect(two.dayRemaining).toBe(1998);

        // The first project's empty bucket stops the second project too.
        const limiter = await getRateLimiter();
        await limiter.drain(dayKey(PROPERTY_URL), 86_400);
        const refused = await inspectUrls(
          first.user.id,
          secondProject.cuid,
          { pageIds: [secondPage.cuid], source: "user" },
          deps(client),
        );
        expect(refused.results[0]).toMatchObject({ status: "quota_exceeded" });
      });
    });

    it("treats a per-minute 429 as the minute message and leaves the day bucket alone", async () => {
      await withCleanDb(async () => {
        const { user, project } = await setup({
          urls: ["https://example.com/a", "https://example.com/b"],
        });
        const client = fakeClient([
          new SearchConsoleApiError(
            "Quota exceeded for quota metric per minute",
            "QUOTA",
            429,
          ),
        ]);
        const { results } = await inspectUrls(
          user.id,
          project.cuid,
          {
            urls: ["https://example.com/a", "https://example.com/b"],
            source: "user",
          },
          deps(client),
        );
        expect(results.map((r) => r.messageKey)).toEqual([
          "urlInspection.quotaMinute",
          "urlInspection.quotaMinute",
        ]);
        expect(results[0]!.message).not.toMatch(/tomorrow/i);
        const quota = await getUrlInspectionQuota(user.id, project.cuid);
        expect(quota.minuteRemaining).toBe(0);
        expect(quota.dayRemaining).toBeGreaterThan(1000);
      });
    });

    it("does not spend a day token when the minute bucket is empty", async () => {
      await withCleanDb(async () => {
        const { user, project } = await setup();
        const limiter = await getRateLimiter();
        await limiter.drain(minuteKey(PROPERTY_URL), 60);
        const client = fakeClient([reading()]);
        const { results } = await inspectUrls(
          user.id,
          project.cuid,
          { urls: ["https://example.com/a"], source: "user" },
          deps(client),
        );
        expect(results[0]).toMatchObject({
          status: "quota_exceeded",
          messageKey: "urlInspection.quotaMinute",
        });
        expect(
          (await getUrlInspectionQuota(user.id, project.cuid)).dayRemaining,
        ).toBe(2000);
      });
    });

    it("lets a user through at 500 left while a scheduled run inspects nothing", async () => {
      await withCleanDb(async () => {
        const { user, project, property } = await setup();
        const limiter = await getRateLimiter();
        // Leave exactly 500 of 2000.
        await limiter.checkRateLimit(dayKey(PROPERTY_URL), 1500, 2000, 86_400);
        expect(
          (await getUrlInspectionQuota(user.id, project.cuid)).dayRemaining,
        ).toBe(500);

        const client = fakeClient([reading()]);
        const scheduled = await runGscSiteHealth(property.id, {
          createClient: async () => ({
            ...client,
            listSitemaps: async () => [],
          }),
          sleep: async () => undefined,
        });
        expect(scheduled).toMatchObject({ status: "quota", inspected: 0 });
        expect(client.inspectUrl).not.toHaveBeenCalled();

        const asUser = await inspectUrls(
          user.id,
          project.cuid,
          { urls: ["https://example.com/a"], source: "user" },
          deps(client),
        );
        expect(asUser.results[0]!.status).toBe("ok");
      });
    });
  });

  describe("authorization lost", () => {
    it("flags the reauth path once and stops asking Google", async () => {
      await withCleanDb(async () => {
        const { user, project, property } = await setup({
          urls: ["https://example.com/a", "https://example.com/b"],
        });
        const client = fakeClient([
          new SearchConsoleApiError("revoked", "AUTH", 401),
        ]);
        const dependencies = deps(client);
        const { results } = await inspectUrls(
          user.id,
          project.cuid,
          {
            urls: ["https://example.com/a", "https://example.com/b"],
            source: "user",
          },
          dependencies,
        );
        expect(results.map((r) => r.status)).toEqual([
          "reauth_required",
          "reauth_required",
        ]);
        expect(client.inspectUrl).toHaveBeenCalledTimes(1);
        expect(dependencies.notifyAuthExpired).toHaveBeenCalledTimes(1);
        expect(dependencies.notifyAuthExpired).toHaveBeenCalledWith({
          projectId: project.id,
          projectGscPropertyId: property.id,
          trigger: "gsc-url-inspection",
        });
      });
    });

    it("makes no call at all when the connection is already marked", async () => {
      await withCleanDb(async () => {
        const { user, project } = await setup();
        await db.update(gscConnections).set({ reauthRequiredAt: new Date() });
        const client = fakeClient([reading()]);
        const { results } = await inspectUrls(
          user.id,
          project.cuid,
          { urls: ["https://example.com/a"], source: "user" },
          deps(client),
        );
        expect(results[0]).toMatchObject({ status: "reauth_required" });
        expect(client.inspectUrl).not.toHaveBeenCalled();
      });
    });
  });

  it("asks Google once when a cuid and its address name the same page", async () => {
    await withCleanDb(async () => {
      const { user, project, pages } = await setup();
      const client = fakeClient([reading()]);
      const { results } = await inspectUrls(
        user.id,
        project.cuid,
        {
          pageIds: [pages[0]!.cuid],
          urls: ["https://example.com/a", "https://example.com/a/"],
          source: "user",
        },
        deps(client),
      );
      expect(results).toHaveLength(1);
      expect(client.inspectUrl).toHaveBeenCalledTimes(1);
      expect(
        (await getUrlInspectionQuota(user.id, project.cuid)).dayRemaining,
      ).toBe(1999);
    });
  });

  it("gives up on a request that Google does not answer and carries on", async () => {
    await withCleanDb(async () => {
      const { user, project } = await setup({
        urls: ["https://example.com/a", "https://example.com/b"],
      });
      const inspectUrl = vi
        .fn()
        .mockImplementationOnce(() => new Promise(() => undefined))
        .mockResolvedValueOnce(reading());
      const client = { inspectUrl, listSitemaps: vi.fn() };
      const { results } = await inspectUrls(
        user.id,
        project.cuid,
        {
          urls: ["https://example.com/a", "https://example.com/b"],
          source: "user",
        },
        { ...deps(client), requestTimeoutMs: 20 },
      );
      expect(results.map((r) => r.status)).toEqual(["failed", "ok"]);
      expect(results[0]).toMatchObject({ messageKey: "urlInspection.timeout" });
    });
  });

  it("fails the targets left when the whole call runs past its deadline", async () => {
    await withCleanDb(async () => {
      const { user, project } = await setup({
        urls: ["https://example.com/a", "https://example.com/b"],
      });
      let clock = FIXED_NOW.getTime();
      const inspectUrl = vi.fn(async () => {
        clock += 70_000;
        return reading();
      });
      const client = { inspectUrl, listSitemaps: vi.fn() };
      const { results } = await inspectUrls(
        user.id,
        project.cuid,
        {
          urls: ["https://example.com/a", "https://example.com/b"],
          source: "user",
        },
        { ...deps(client), now: () => new Date(clock), deadlineMs: 60_000 },
      );
      expect(results.map((r) => r.status)).toEqual(["ok", "failed"]);
      expect(results[1]).toMatchObject({ messageKey: "urlInspection.timeout" });
      expect(inspectUrl).toHaveBeenCalledTimes(1);
    });
  });

  it("answers a permission error with its own message key and stops asking", async () => {
    await withCleanDb(async () => {
      const { user, project } = await setup({
        urls: ["https://example.com/a", "https://example.com/b"],
      });
      const client = fakeClient([
        new SearchConsoleApiError(
          "User does not have access",
          "PERMISSION",
          403,
        ),
      ]);
      const { results } = await inspectUrls(
        user.id,
        project.cuid,
        {
          urls: ["https://example.com/a", "https://example.com/b"],
          source: "user",
        },
        deps(client),
      );
      expect(results.map((r) => r.messageKey)).toEqual([
        "urlInspection.permissionDenied",
        "urlInspection.permissionDenied",
      ]);
      expect(client.inspectUrl).toHaveBeenCalledTimes(1);
    });
  });

  it("reports a failing target without failing the call", async () => {
    await withCleanDb(async () => {
      const { user, project } = await setup({
        urls: ["https://example.com/a", "https://example.com/b"],
      });
      const client = fakeClient([
        new SearchConsoleApiError("Bad URL", "REQUEST", 400),
        reading(),
      ]);
      const { results } = await inspectUrls(
        user.id,
        project.cuid,
        {
          urls: ["https://example.com/a", "https://example.com/b"],
          source: "user",
        },
        deps(client),
      );
      expect(results.map((r) => r.status)).toEqual(["failed", "ok"]);
      expect(results[0]!.message).toBe("Bad URL");
      // A failed attempt of a person is not part of the page's history.
      expect(await db.select().from(pageInspectionEvents)).toHaveLength(1);
    });
  });
});

describeIntegration("nightly site health and the history", () => {
  it("records its inspections as schedule rows with the same diff", async () => {
    await withCleanDb(async () => {
      const { user, project, property, pages } = await setup();
      const client = fakeClient([
        reading(),
        reading({ coverageState: "Crawled - currently not indexed" }),
      ]);
      const run = () =>
        runGscSiteHealth(property.id, {
          createClient: async () => ({
            ...client,
            listSitemaps: async () => [],
          }),
          sleep: async () => undefined,
        });
      await run();
      // Due again three days later.
      vi.setSystemTime(new Date(FIXED_NOW.getTime() + 4 * 86_400_000));
      await run();

      const history = await listUrlInspections(user.id, project.cuid, {
        pageId: pages[0]!.cuid,
      });
      expect(history.items.map((i) => [i.source, i.changedFields])).toEqual([
        ["schedule", ["coverage_state"]],
        ["schedule", []],
      ]);
    });
  });

  it("does not inspect when the owner switched the re-inspection off", async () => {
    await withCleanDb(async () => {
      const { user, project, property } = await setup();
      expect(
        await setUrlInspectionRecheck(user.id, project.cuid, false),
      ).toEqual({ recheckEnabled: false });
      const client = fakeClient([reading()]);
      const result = await runGscSiteHealth(property.id, {
        createClient: async () => ({
          ...client,
          listSitemaps: async () => [],
        }),
        sleep: async () => undefined,
      });
      expect(result).toMatchObject({ status: "done", inspected: 0 });
      expect(client.inspectUrl).not.toHaveBeenCalled();
      expect(
        (await getUrlInspectionQuota(user.id, project.cuid)).recheckEnabled,
      ).toBe(false);
    });
  });

  it("lists a project's latest inspections of any page, newest first, and not another project's", async () => {
    await withCleanDb(async () => {
      const mine = await setup({
        urls: ["https://example.com/a", "https://example.com/b"],
      });
      const other = await setup();
      const client = fakeClient([reading()]);
      for (const [index, page] of mine.pages.entries()) {
        vi.setSystemTime(new Date(FIXED_NOW.getTime() + index * 1000));
        await inspectUrls(
          mine.user.id,
          mine.project.cuid,
          { pageIds: [page.cuid], source: "user" },
          deps(client),
        );
      }
      await inspectUrls(
        other.user.id,
        other.project.cuid,
        { pageIds: [other.pages[0]!.cuid], source: "user" },
        deps(client),
      );

      const recent = await listUrlInspections(mine.user.id, mine.project.cuid);
      expect(recent.items.map((i) => i.url)).toEqual([
        "https://example.com/b",
        "https://example.com/a",
      ]);
      const limited = await listUrlInspections(
        mine.user.id,
        mine.project.cuid,
        { limit: 1 },
      );
      expect(limited.items).toHaveLength(1);
      // Rows of other projects stay out of the query's reach.
      const rows = await db
        .select()
        .from(pageInspectionEvents)
        .where(eq(pageInspectionEvents.projectId, other.project.id));
      expect(rows).toHaveLength(1);
    });
  });
});
