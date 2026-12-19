import { afterEach, expect, it, vi } from "vitest";
import { and, asc, eq } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";

import { db } from "#server/db";
import {
  bingConnections,
  bingCrawlDaily,
  bingCrawlIssueDaily,
  bingLinkCountsDaily,
  bingPageWeekly,
  bingQueryWeekly,
  bingSyncRuns,
  bingTrafficDaily,
  projectBingSites,
  syncEvents,
} from "#server/db/schema.postgres";
import { BingClientError } from "#server/services/bing/errors";
import {
  bingFixtures,
  fakeBingServer,
  resetBingFakes,
  wcf,
  wcfDate,
} from "#server/test/bing-fake-server";
import {
  createFakeBingTransport,
  type FakeBingData,
} from "#server/test/bing-fake-transport";
import {
  makeBingConnection,
  makeBingSite,
  makePage,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import { decryptToken, encryptToken } from "#server/utils/google-oauth";

// Hoisted above the imports by Vitest, so env.ts sees these values.
vi.hoisted(() => {
  process.env.BING_CLIENT_ID ??= "test-bing-client";
  process.env.BING_CLIENT_SECRET ??= "test-bing-secret";
  process.env.OAUTH_STATE_SECRET ??= "test-oauth-state-secret";
});

const { runBingSyncJob } = await import("../sync-job");

const NOW = new Date("2026-12-19T04:15:00.000Z");

function data(overrides: Partial<FakeBingData> = {}): FakeBingData {
  return {
    traffic: [
      { date: wcfDate("2026-12-01"), clicks: 4, impressions: 40 },
      { date: wcfDate("2026-12-02"), clicks: 6, impressions: 60 },
    ],
    queries: [
      {
        query: "bing seo",
        date: wcfDate("2026-12-05"),
        clicks: 2,
        impressions: 20,
        avgClickPosition: 3,
        avgImpressionPosition: 4,
      },
      {
        query: "bing seo",
        date: wcfDate("2026-12-12"),
        clicks: 0,
        impressions: 10,
        avgClickPosition: 0,
        avgImpressionPosition: 9,
      },
    ],
    pages: [
      {
        page: "https://example.com/a/",
        date: wcfDate("2026-12-05"),
        clicks: 1,
        impressions: 10,
        avgClickPosition: 2,
        avgImpressionPosition: 5,
      },
      {
        page: "https://example.com/unknown",
        date: wcfDate("2026-12-05"),
        clicks: 0,
        impressions: 3,
        avgClickPosition: 0,
        avgImpressionPosition: 11,
      },
    ],
    crawl: [
      {
        date: wcfDate("2026-12-01"),
        crawledPages: 10,
        crawlErrors: 1,
        inIndex: 9,
        inLinks: 3,
        code2xx: 8,
        code301: 1,
        code302: 0,
        code4xx: 1,
        code5xx: 0,
        allOtherCodes: 0,
        blockedByRobotsTxt: 0,
        containsMalware: 0,
      },
    ],
    issues: [
      { url: "https://example.com/gone", httpCode: 404, issues: 8, inLinks: 2 },
    ],
    linkCountPages: [
      {
        links: [
          { url: "https://example.com/a", count: 7 },
          { url: "https://example.com/b", count: 1 },
        ],
        totalPages: 1,
      },
    ],
    ...overrides,
  };
}

async function setup(options: { reauth?: boolean } = {}) {
  const user = await makeUser();
  const project = await makeProject({ userId: user.id });
  const page = await makePage({
    projectId: project.id,
    url: "https://example.com/a",
    statusCode: 200,
  });
  const connection = await makeBingConnection({
    userId: user.id,
    reauthRequiredAt: options.reauth ? new Date() : null,
  });
  const site = await makeBingSite({
    projectId: project.id,
    bingConnectionId: connection.id,
    siteUrl: "https://example.com/",
    lastSyncStatus: "queued",
  });
  return { user, project, page, connection, site };
}

async function count(table: PgTable): Promise<number> {
  return (await db.select().from(table)).length;
}

describeIntegration("runBingSyncJob", () => {
  afterEach(() => resetBingFakes());

  it("writes every dataset, links pages and records runs, status and event", async () => {
    await withCleanDb(async () => {
      const { project, page, site } = await setup();
      const transport = createFakeBingTransport(data());

      const outcome = await runBingSyncJob(
        "connect",
        { projectId: project.id, siteId: site.id },
        { transport, now: NOW },
      );

      expect(outcome).toMatchObject({
        status: "completed",
        result: { status: "ok", rowsWritten: 10 },
      });
      expect(await db.select().from(bingTrafficDaily)).toHaveLength(2);
      expect(await db.select().from(bingQueryWeekly)).toHaveLength(2);
      const pages = await db
        .select()
        .from(bingPageWeekly)
        .orderBy(asc(bingPageWeekly.pageUrl));
      // The trailing slash does not hide the page.
      expect(pages.map((row) => row.pageId)).toEqual([page.id, null]);
      expect(await db.select().from(bingCrawlDaily)).toHaveLength(1);
      const issues = await db.select().from(bingCrawlIssueDaily);
      expect(issues).toHaveLength(1);
      expect(issues[0]).toMatchObject({
        capturedOn: "2026-12-19",
        issuesFlags: 8,
      });
      const links = await db
        .select()
        .from(bingLinkCountsDaily)
        .orderBy(asc(bingLinkCountsDaily.pageUrl));
      expect(links.map((row) => [row.pageUrl, row.pageId])).toEqual([
        ["https://example.com/a", page.id],
        ["https://example.com/b", null],
      ]);

      const runs = await db
        .select()
        .from(bingSyncRuns)
        .orderBy(asc(bingSyncRuns.id));
      expect(runs.map((run) => [run.dataset, run.status, run.trigger])).toEqual(
        [
          ["traffic", "ok", "connect"],
          ["queries", "ok", "connect"],
          ["pages", "ok", "connect"],
          ["crawl", "ok", "connect"],
          ["issues", "ok", "connect"],
          ["links", "ok", "connect"],
        ],
      );
      expect(runs.every((run) => run.completedAt !== null)).toBe(true);

      const [stored] = await db
        .select()
        .from(projectBingSites)
        .where(eq(projectBingSites.id, site.id));
      expect(stored).toMatchObject({
        lastSyncStatus: "ok",
        lastSyncError: null,
      });
      expect(stored!.lastSyncAt?.toISOString()).toBe(NOW.toISOString());

      const [event] = await db
        .select()
        .from(syncEvents)
        .where(eq(syncEvents.projectId, project.id));
      expect(event).toMatchObject({
        type: "bing-sync-complete",
        title: "Bing-Abgleich abgeschlossen",
      });
    });
  });

  it("is idempotent: a re-run changes no row count and updates weekly rows in place", async () => {
    await withCleanDb(async () => {
      const { project, site } = await setup();
      const args = { projectId: project.id, siteId: site.id };

      await runBingSyncJob("scheduled", args, {
        transport: createFakeBingTransport(data()),
        now: NOW,
      });
      const before = await Promise.all([
        count(bingTrafficDaily),
        count(bingQueryWeekly),
        count(bingPageWeekly),
        count(bingCrawlDaily),
        count(bingCrawlIssueDaily),
        count(bingLinkCountsDaily),
      ]);

      const later = data();
      later.queries![0]!.clicks = 99;
      later.queries![0]!.impressions = 500;
      await runBingSyncJob("scheduled", args, {
        transport: createFakeBingTransport(later),
        now: NOW,
      });
      const after = await Promise.all([
        count(bingTrafficDaily),
        count(bingQueryWeekly),
        count(bingPageWeekly),
        count(bingCrawlDaily),
        count(bingCrawlIssueDaily),
        count(bingLinkCountsDaily),
      ]);

      expect(after).toEqual(before);
      const [updated] = await db
        .select()
        .from(bingQueryWeekly)
        .where(
          and(
            eq(bingQueryWeekly.periodDate, "2026-12-05"),
            eq(bingQueryWeekly.query, "bing seo"),
          ),
        );
      expect(updated).toMatchObject({ clicks: 99, impressions: 500 });
      expect(await db.select().from(bingSyncRuns)).toHaveLength(12);
    });
  });

  it("keeps issue snapshots of earlier days as history", async () => {
    await withCleanDb(async () => {
      const { project, site } = await setup();
      const args = { projectId: project.id, siteId: site.id };

      await runBingSyncJob("scheduled", args, {
        transport: createFakeBingTransport(data()),
        now: NOW,
      });
      await runBingSyncJob("scheduled", args, {
        transport: createFakeBingTransport(data({ issues: [] })),
        now: new Date("2026-12-20T04:15:00.000Z"),
      });

      const issues = await db.select().from(bingCrawlIssueDaily);
      expect(issues.map((row) => row.capturedOn)).toEqual(["2026-12-19"]);
    });
  });

  it("leaves the other datasets in place when one fails and reports a partial run", async () => {
    await withCleanDb(async () => {
      const { project, site } = await setup();
      const transport = createFakeBingTransport(data());
      transport.failNext(
        "getPageStats",
        new BingClientError("SCHEMA", "GetPageStats"),
      );

      const outcome = await runBingSyncJob(
        "manual",
        { projectId: project.id, siteId: site.id },
        { transport, now: NOW },
      );

      expect(outcome).toMatchObject({ result: { status: "partial" } });
      expect(await db.select().from(bingPageWeekly)).toHaveLength(0);
      expect(await db.select().from(bingTrafficDaily)).toHaveLength(2);
      expect(await db.select().from(bingLinkCountsDaily)).toHaveLength(2);
      const runs = await db.select().from(bingSyncRuns);
      expect(runs.find((run) => run.dataset === "pages")).toMatchObject({
        status: "failed",
        errorCode: "SCHEMA",
      });
      const [stored] = await db
        .select()
        .from(projectBingSites)
        .where(eq(projectBingSites.id, site.id));
      expect(stored).toMatchObject({
        lastSyncStatus: "partial",
        lastSyncError: "SCHEMA",
      });
    });
  });

  it("flags the connection on an auth error that survives a retry and skips later runs", async () => {
    await withCleanDb(async () => {
      const { project, site, connection } = await setup();
      const transport = createFakeBingTransport(data());
      const auth = new BingClientError("AUTH_ERROR", "GetQueryStats");
      transport.failNext("getQueryStats", auth);
      transport.failNext("getQueryStats", auth);
      const args = { projectId: project.id, siteId: site.id };

      await expect(
        runBingSyncJob("scheduled", args, { transport, now: NOW }),
      ).rejects.toBe(auth);

      const [flagged] = await db
        .select()
        .from(bingConnections)
        .where(eq(bingConnections.id, connection.id));
      expect(flagged!.reauthRequiredAt).not.toBeNull();
      const [stored] = await db
        .select()
        .from(projectBingSites)
        .where(eq(projectBingSites.id, site.id));
      expect(stored).toMatchObject({
        lastSyncStatus: "auth_expired",
        lastSyncError: "AUTH_ERROR",
      });
      // The traffic run before it stays; nothing after the failing one started.
      expect(await db.select().from(bingTrafficDaily)).toHaveLength(2);
      expect(await db.select().from(bingCrawlDaily)).toHaveLength(0);

      expect(
        await runBingSyncJob("scheduled", args, {
          transport: createFakeBingTransport(data()),
          now: NOW,
        }),
      ).toEqual({ status: "skipped", reason: "reauth_required" });
    });
  });

  it("skips a site of another project and a site without connection", async () => {
    await withCleanDb(async () => {
      const { project, site } = await setup();
      const other = await makeProject({
        userId: (await makeUser()).id,
      });
      const bare = await makeBingSite({ projectId: other.id });

      expect(
        await runBingSyncJob(
          "manual",
          { projectId: other.id, siteId: site.id },
          { transport: createFakeBingTransport(data()), now: NOW },
        ),
      ).toEqual({ status: "skipped", reason: "site_missing" });
      expect(
        await runBingSyncJob(
          "manual",
          { projectId: other.id, siteId: bare.id },
          { transport: createFakeBingTransport(data()), now: NOW },
        ),
      ).toEqual({ status: "skipped", reason: "disconnected" });
      expect(await db.select().from(bingSyncRuns)).toHaveLength(0);
      void project;
    });
  });

  it("refreshes an expiring token through Bing, persists the rotated one and syncs with it", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const [connection] = await db
        .insert(bingConnections)
        .values({
          cuid: `sync-${Math.random().toString(36).slice(2)}`,
          userId: user.id,
          accountEmail: "b@example.com",
          accessTokenEncrypted: await encryptToken("old-access"),
          refreshTokenEncrypted: await encryptToken("old-refresh"),
          scopes: ["webmaster.manage"],
          expiresAt: new Date(Date.now() + 30_000),
        })
        .returning();
      const site = await makeBingSite({
        projectId: project.id,
        bingConnectionId: connection!.id,
        siteUrl: "https://example.com/",
      });
      const server = fakeBingServer((request) => {
        switch (request.methodName) {
          case "token":
            return {
              body: {
                access_token: "new-access",
                refresh_token: "new-refresh",
                token_type: "bearer",
                expires_in: 3599,
              },
            };
          case "GetRankAndTrafficStats":
            return {
              body: bingFixtures.traffic([
                { day: "2026-12-01", clicks: 3, impressions: 30 },
              ]),
            };
          case "GetQueryStats":
            return {
              body: bingFixtures.queryStats([
                {
                  query: "alpha",
                  day: "2026-12-05",
                  clicks: 1,
                  impressions: 9,
                  impressionPosition: 4,
                },
              ]),
            };
          case "GetLinkCounts":
            return { body: bingFixtures.linkCounts([], 1) };
          default:
            return { body: wcf([]) };
        }
      });

      const outcome = await runBingSyncJob(
        "scheduled",
        { projectId: project.id, siteId: site.id },
        { now: NOW },
      );

      expect(outcome).toMatchObject({ result: { status: "ok" } });
      const apiCalls = server.requests.filter(
        (request) => request.methodName !== "token",
      );
      expect(apiCalls.length).toBeGreaterThanOrEqual(6);
      expect(
        apiCalls.every(
          (request) => request.headers.authorization === "Bearer new-access",
        ),
      ).toBe(true);
      const [after] = await db
        .select()
        .from(bingConnections)
        .where(eq(bingConnections.id, connection!.id));
      expect(await decryptToken(after!.accessTokenEncrypted)).toBe(
        "new-access",
      );
      expect(await decryptToken(after!.refreshTokenEncrypted)).toBe(
        "new-refresh",
      );
      expect(await db.select().from(bingTrafficDaily)).toHaveLength(1);
      expect(await db.select().from(bingQueryWeekly)).toHaveLength(1);
    });
  });

  it("flags the connection when Bing refuses the refresh", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const connection = await makeBingConnection({
        userId: user.id,
        expiresAt: new Date(Date.now() - 1000),
      });
      const site = await makeBingSite({
        projectId: project.id,
        bingConnectionId: connection.id,
      });
      await db
        .update(bingConnections)
        .set({
          accessTokenEncrypted: await encryptToken("old-access"),
          refreshTokenEncrypted: await encryptToken("old-refresh"),
        })
        .where(eq(bingConnections.id, connection.id));
      fakeBingServer(() => ({ status: 400, body: { error: "invalid_grant" } }));

      await expect(
        runBingSyncJob(
          "scheduled",
          { projectId: project.id, siteId: site.id },
          { now: NOW },
        ),
      ).rejects.toMatchObject({ code: "AUTH_ERROR" });

      const [flagged] = await db
        .select()
        .from(bingConnections)
        .where(eq(bingConnections.id, connection.id));
      expect(flagged!.reauthRequiredAt).not.toBeNull();
      expect(await db.select().from(bingSyncRuns)).toHaveLength(0);
    });
  });
});
