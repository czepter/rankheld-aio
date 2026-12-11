import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import { and, asc, eq, sql } from "drizzle-orm";

import { db } from "#server/db";
import {
  gaConnections,
  gaDaily,
  gaDailyLandingPage,
  projectGaProperties,
} from "#server/db/schema.postgres";
import { describeIntegration, truncateAll } from "#server/test/harness";
import { makePage, makeProject, makeUser } from "#server/test/factories";
import { ServiceError } from "#server/services/errors";
import { getAnalyticsGate } from "#server/services/analytics/gate";
import {
  connectGaProperty,
  disconnectProjectAnalytics,
} from "#server/services/analytics/connect";
import { runGaSyncJob } from "#server/services/analytics/jobs";
import {
  getAnalyticsSummary,
  getPageAnalytics,
  listUnmatchedLandingPages,
  runArchiveReport,
} from "#server/services/analytics/read";
import {
  ANALYTICS_REPORT_KEYS,
  runAnalyticsReport,
  type ReportCache,
} from "#server/services/analytics/reports";
import { backfillWindows } from "#server/services/analytics/sync";
import {
  GaClientError,
  __setGaTransportFactoryForTests,
  type GaTransport,
} from "#server/services/analytics/ga-transport";
import {
  disallowedFields,
  type GaRunReportRequest,
} from "#server/services/analytics/ga-fields";
import { notifyGaAuthExpired } from "#server/workers/lib/ga-auth-expired-notification";
import { analyticsReportBodySchema } from "#server/utils/ga-input";

vi.mock("#server/utils/ga-sync", () => ({
  enqueueGaBackfill: vi.fn(),
  enqueueGaIncremental: vi.fn(),
}));

vi.mock("#server/services/events/project-events", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("#server/services/events/project-events")
  >()),
  publishProjectEvent: vi.fn(),
}));

const NOW = new Date("2026-07-15T12:00:00.000Z");

type FakeOptions = {
  /** Multiplies the sessions of every day, to prove an update in place. */
  sessionsOf?: (date: string) => number;
  skipDates?: Set<string>;
};

function gaDate(iso: string) {
  return iso.replaceAll("-", "");
}

function eachDay(from: string, to: string) {
  const days: string[] = [];
  for (
    let t = Date.parse(`${from}T00:00:00Z`);
    t <= Date.parse(`${to}T00:00:00Z`);
    t += 86_400_000
  ) {
    days.push(new Date(t).toISOString().slice(0, 10));
  }
  return days;
}

function fakeTransport(options: FakeOptions = {}) {
  const requests: GaRunReportRequest[] = [];
  const revoke = vi.fn(async () => undefined);
  const transport: GaTransport = {
    async runReport(_propertyId, request) {
      requests.push(request);
      const hasHost = request.dimensions.includes("hostName");
      const isDaily =
        request.dimensions.length === 1 && request.dimensions[0] === "date";
      if (!isDaily && !hasHost) {
        return {
          rows: [],
          rowCount: 0,
          totals: null,
          metadata: { sampled: false, thresholded: false, otherRow: false },
        };
      }
      const rows = [];
      for (const day of eachDay(request.startDate, request.endDate)) {
        if (options.skipDates?.has(day)) continue;
        const sessions = options.sessionsOf?.(day) ?? 16;
        // `share` is a fraction of 1/8, so every figure stays a whole number.
        const values = (share: number) =>
          request.metrics.map((metric) => {
            switch (metric) {
              case "sessions":
                return sessions * share;
              case "engagedSessions":
                return (sessions / 2) * share;
              default:
                return 8 * share;
            }
          });
        if (isDaily) {
          rows.push({ dimensions: [gaDate(day)], metrics: values(1) });
        } else {
          rows.push(
            {
              dimensions: [gaDate(day), "www.example.com", "/Blog/Post/?utm=x"],
              metrics: values(0.5),
            },
            {
              dimensions: [gaDate(day), "www.example.com", "/blog/post?a=2"],
              metrics: values(0.125),
            },
            {
              dimensions: [gaDate(day), "www.example.com", "/blog/post"],
              metrics: values(0.125),
            },
            {
              dimensions: [gaDate(day), "www.example.com", "/unknown"],
              metrics: values(0.25),
            },
          );
        }
      }
      return {
        rows,
        rowCount: rows.length,
        totals: null,
        metadata: { sampled: false, thresholded: true, otherRow: false },
      };
    },
    async getProperty(propertyId) {
      return {
        propertyId,
        propertyName: "Example GA4",
        accountName: "Example",
        accountId: "1",
        currency: "EUR",
        timeZone: "Europe/Berlin",
      };
    },
    async listProperties() {
      return [];
    },
    revoke,
  };
  return { transport, requests, revoke };
}

describeIntegration("Google Analytics 4 backend", () => {
  let userId: string;
  let projectId: number;
  let projectCuid: string;
  let connectionId: number;
  let propertyRowId: number;
  let pageId: number;

  beforeEach(async () => {
    await truncateAll();
    const user = await makeUser();
    userId = user.id;
    const project = await makeProject({ userId });
    projectId = project.id;
    projectCuid = project.cuid;
    const page = await makePage({
      projectId,
      url: "https://example.com/blog/post",
    });
    pageId = page.id;

    const [connection] = await db
      .insert(gaConnections)
      .values({
        userId,
        googleAccountEmail: "ga@example.com",
        accessTokenEncrypted: "enc-access",
        refreshTokenEncrypted: "enc-refresh",
        scopes: ["https://www.googleapis.com/auth/analytics.readonly"],
        expiresAt: new Date(NOW.getTime() + 3_600_000),
      })
      .returning({ id: gaConnections.id });
    connectionId = connection!.id;

    const [property] = await db
      .insert(projectGaProperties)
      .values({
        projectId,
        gaConnectionId: connectionId,
        propertyId: "123456",
        propertyName: "Example GA4",
      })
      .returning({ id: projectGaProperties.id });
    propertyRowId = property!.id;
  });

  afterEach(() => {
    __setGaTransportFactoryForTests();
  });

  afterAll(async () => {
    await truncateAll();
  });

  async function backfill(fake = fakeTransport()) {
    const outcome = await runGaSyncJob(
      "backfill",
      { projectGaPropertyId: propertyRowId, projectId },
      { transport: fake.transport, now: NOW },
    );
    expect(outcome.status).toBe("completed");
    return fake;
  }

  it("backfills 14 months of days and matches landing pages to pages", async () => {
    await backfill();

    const windows = backfillWindows(NOW, 14);
    const expectedDays = eachDay(windows[0]!.from, windows.at(-1)!.to).length;
    const [{ count }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(gaDaily)
      .where(eq(gaDaily.projectGaPropertyId, propertyRowId));
    expect(count).toBe(expectedDays);
    expect(expectedDays).toBeGreaterThan(14 * 28);

    // `/blog/post?a=2` and `/blog/post` fold into one stored row; the case of
    // a path is kept, only the matching ignores it.
    const matched = await db
      .select()
      .from(gaDailyLandingPage)
      .where(
        and(
          eq(gaDailyLandingPage.projectGaPropertyId, propertyRowId),
          eq(gaDailyLandingPage.date, "2026-07-15"),
        ),
      )
      .orderBy(asc(gaDailyLandingPage.landingPath));
    const byPath = new Map(matched.map((row) => [row.landingPath, row]));
    expect([...byPath.keys()].sort()).toEqual([
      "/Blog/Post/",
      "/blog/post",
      "/unknown",
    ]);
    expect(byPath.get("/Blog/Post/")!.pageId).toBe(pageId);
    expect(byPath.get("/blog/post")!.pageId).toBe(pageId);
    expect(byPath.get("/blog/post")!.sessions).toBe(4);
    expect(byPath.get("/unknown")!.pageId).toBeNull();

    const [property] = await db
      .select()
      .from(projectGaProperties)
      .where(eq(projectGaProperties.id, propertyRowId));
    expect(property!.backfillStatus).toBe("completed");
    expect(property!.lastSyncNotes).toMatchObject({ thresholded: true });
  });

  it("refetches exactly the last four days and updates changed values in place", async () => {
    await backfill();

    const fake = fakeTransport({
      sessionsOf: (day) => (day === "2026-07-13" ? 96 : 16),
      skipDates: new Set(["2026-07-12"]),
    });
    const outcome = await runGaSyncJob(
      "incremental",
      { projectGaPropertyId: propertyRowId, projectId },
      { transport: fake.transport, now: NOW },
    );
    expect(outcome.status).toBe("completed");

    for (const request of fake.requests) {
      expect(request.startDate).toBe("2026-07-12");
      expect(request.endDate).toBe("2026-07-15");
    }

    const rows = await db
      .select()
      .from(gaDaily)
      .where(eq(gaDaily.projectGaPropertyId, propertyRowId));
    const byDate = new Map(rows.map((row) => [row.date, row.sessions]));
    expect(byDate.get("2026-07-13")).toBe(96);
    // A day Google no longer reports inside the window is dropped.
    expect(byDate.has("2026-07-12")).toBe(false);
    // Older days are not touched.
    expect(byDate.get("2026-07-11")).toBe(16);
  });

  it("skips the incremental run while the backfill is pending", async () => {
    const fake = fakeTransport();
    const outcome = await runGaSyncJob(
      "incremental",
      { projectGaPropertyId: propertyRowId, projectId },
      { transport: fake.transport, now: NOW },
    );
    expect(outcome).toEqual({ status: "skipped", reason: "backfill_pending" });
    expect(fake.requests).toHaveLength(0);
  });

  it("reads the card, the page detail and the reports of the archive without asking Google", async () => {
    await backfill();
    const failing = () => {
      throw new Error("the archive must not call Google");
    };
    __setGaTransportFactoryForTests(failing as never);

    const summary = await getAnalyticsSummary(userId, projectCuid, NOW);
    expect(summary).toMatchObject({
      status: "ok",
      hasData: true,
      dataThrough: "2026-07-15",
    });
    if (!summary.hasData) throw new Error("expected data");
    expect(summary.current.sessions).toBe(28 * 16);
    expect(summary.current.engagementRate).toBeCloseTo(0.5);
    expect(summary.showRevenue).toBe(true);

    const detail = await getPageAnalytics({
      projectId,
      pageIds: [pageId],
      range: { startDate: "2026-07-01", endDate: "2026-07-15" },
      comparisonRange: { startDate: "2026-06-16", endDate: "2026-06-30" },
    });
    expect(detail?.sessions).toBe(15 * 12);

    const unmatched = await listUnmatchedLandingPages(userId, projectCuid, {
      startDate: "2026-07-01",
      endDate: "2026-07-15",
      page: 1,
    });
    expect(unmatched.rows.map((row) => row.landingPath)).toEqual(["/unknown"]);
    expect(unmatched.unmatchedShare).toBeCloseTo(0.25);

    const archive = await runArchiveReport(
      userId,
      projectCuid,
      "landing_pages",
      { startDate: "2026-07-01", endDate: "2026-07-15", limit: 100, offset: 0 },
    );
    expect(archive.total).toBe(3);
  });

  it("reports the gate state", async () => {
    expect(await getAnalyticsGate(projectId)).toMatchObject({ status: "ok" });
    const other = await makeProject({ userId });
    expect(await getAnalyticsGate(other.id)).toMatchObject({
      status: "missing",
    });
  });

  it("marks the connection and sends one mail per 30 days when Google refuses the grant", async () => {
    const reserved = new Set<string>();
    const sendEmail = vi.fn(async () => undefined);
    const deps = {
      baseUrl: "https://app.example",
      sendEmail: sendEmail as never,
      reserveNotification: async (key: string) => {
        if (reserved.has(key)) return false;
        reserved.add(key);
        return true;
      },
    };
    const args = {
      projectId,
      projectGaPropertyId: propertyRowId,
      trigger: "ga-incremental" as const,
    };

    expect(await notifyGaAuthExpired(args, deps)).toEqual({ status: "sent" });
    expect(await notifyGaAuthExpired(args, deps)).toMatchObject({
      status: "skipped",
      reason: "deduped",
    });
    expect(sendEmail).toHaveBeenCalledTimes(1);

    const [connection] = await db
      .select()
      .from(gaConnections)
      .where(eq(gaConnections.id, connectionId));
    expect(connection!.reauthRequiredAt).not.toBeNull();
    expect(await getAnalyticsGate(projectId)).toMatchObject({
      status: "reauth",
    });

    const fake = fakeTransport();
    expect(
      await runGaSyncJob(
        "backfill",
        { projectGaPropertyId: propertyRowId, projectId },
        { transport: fake.transport, now: NOW },
      ),
    ).toEqual({ status: "skipped", reason: "reauth_required" });
  });

  it("disconnects and keeps the stored days, or deletes them", async () => {
    const fake = fakeTransport();
    await backfill(fake);
    __setGaTransportFactoryForTests(async () => fake.transport);

    await disconnectProjectAnalytics({
      userId,
      projectCuid,
      deleteData: false,
    });
    expect(fake.revoke).toHaveBeenCalledTimes(1);
    expect(
      await db
        .select()
        .from(gaConnections)
        .where(eq(gaConnections.id, connectionId)),
    ).toHaveLength(0);
    const [kept] = await db
      .select()
      .from(projectGaProperties)
      .where(eq(projectGaProperties.id, propertyRowId));
    expect(kept!.disconnectedAt).not.toBeNull();
    expect(kept!.gaConnectionId).toBeNull();
    const [{ count }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(gaDaily)
      .where(eq(gaDaily.projectGaPropertyId, propertyRowId));
    expect(count).toBeGreaterThan(0);
    expect(await getAnalyticsGate(projectId)).toMatchObject({
      status: "missing",
    });

    await disconnectProjectAnalytics({
      userId,
      projectCuid,
      deleteData: true,
    });
    expect(
      await db
        .select()
        .from(gaDaily)
        .where(eq(gaDaily.projectGaPropertyId, propertyRowId)),
    ).toHaveLength(0);
    expect(
      await db
        .select()
        .from(projectGaProperties)
        .where(eq(projectGaProperties.id, propertyRowId)),
    ).toHaveLength(0);
  });

  it("refuses to connect a second time unless reconnecting the same property", async () => {
    const fake = fakeTransport();
    __setGaTransportFactoryForTests(async () => fake.transport);

    await expect(
      connectGaProperty(userId, projectCuid, {
        gaConnectionId: connectionId,
        propertyId: "123456",
      }),
    ).rejects.toMatchObject({
      statusCode: 409,
      data: { code: "analytics_already_connected" },
    });
    await expect(
      connectGaProperty(userId, projectCuid, {
        gaConnectionId: connectionId,
        propertyId: "999",
        reconnect: true,
      }),
    ).rejects.toMatchObject({
      statusCode: 409,
      data: { code: "analytics_property_change" },
    });
    await expect(
      connectGaProperty(userId, projectCuid, {
        gaConnectionId: connectionId + 1000,
        propertyId: "123456",
      }),
    ).rejects.toBeInstanceOf(ServiceError);
  });

  describe("live reports", () => {
    function memoryCache(): ReportCache & { size: () => number } {
      const store = new Map<string, string>();
      return {
        async get(key) {
          return store.get(key) ?? null;
        },
        async set(key, value) {
          store.set(key, value);
        },
        size: () => store.size,
      };
    }

    const params = {
      startDate: "2026-07-01",
      endDate: "2026-07-15",
      limit: 100,
      offset: 0,
      organicOnly: true,
    };
    const limiter = async () => ({ allowed: true, resetAt: 0 });

    it("only sends allowed, aggregated fields for every report", async () => {
      const fake = fakeTransport();
      __setGaTransportFactoryForTests(async () => fake.transport);
      for (const report of ANALYTICS_REPORT_KEYS) {
        const result = await runAnalyticsReport(
          userId,
          projectCuid,
          report,
          params,
          { cache: memoryCache(), limiter },
        );
        expect(result.cached).toBe(false);
        expect(Array.isArray(result.rows)).toBe(true);
      }
      expect(fake.requests.length).toBeGreaterThan(0);
      for (const request of fake.requests) {
        expect(disallowedFields(request)).toEqual([]);
      }
    });

    it("answers a repeated report from the cache without a request", async () => {
      const fake = fakeTransport();
      __setGaTransportFactoryForTests(async () => fake.transport);
      const cache = memoryCache();
      const first = await runAnalyticsReport(
        userId,
        projectCuid,
        "page_performance",
        params,
        { cache, limiter },
      );
      const requestsAfterFirst = fake.requests.length;
      const second = await runAnalyticsReport(
        userId,
        projectCuid,
        "page_performance",
        params,
        { cache, limiter },
      );
      expect(first.cached).toBe(false);
      expect(second.cached).toBe(true);
      expect(fake.requests.length).toBe(requestsAfterFirst);
    });

    it("turns a quota error into the message the UI shows", async () => {
      const quota: GaTransport = {
        ...fakeTransport().transport,
        async runReport() {
          throw new GaClientError("quota", "QUOTA_ERROR");
        },
      };
      __setGaTransportFactoryForTests(async () => quota);
      await expect(
        runAnalyticsReport(userId, projectCuid, "acquisition", params, {
          cache: memoryCache(),
          limiter,
        }),
      ).rejects.toMatchObject({
        statusCode: 429,
        message: "Analytics-Kontingent erreicht, bitte später erneut",
      });
    });

    it("marks the connection when Google refuses the token during a report", async () => {
      const refused: GaTransport = {
        ...fakeTransport().transport,
        async runReport() {
          throw new GaClientError("expired", "AUTH_ERROR");
        },
      };
      __setGaTransportFactoryForTests(async () => refused);
      await expect(
        runAnalyticsReport(userId, projectCuid, "acquisition", params, {
          cache: memoryCache(),
          limiter,
        }),
      ).rejects.toMatchObject({
        statusCode: 409,
        data: { code: "analytics_reauth_required" },
      });
      expect(await getAnalyticsGate(projectId)).toMatchObject({
        status: "reauth",
      });
    });

    it("refuses another user's project", async () => {
      const stranger = await makeUser();
      await expect(
        runAnalyticsReport(stranger.id, projectCuid, "acquisition", params, {
          cache: memoryCache(),
          limiter,
        }),
      ).rejects.toBeInstanceOf(ServiceError);
    });
  });

  describe("report request body", () => {
    const base = { startDate: "2026-07-01", endDate: "2026-07-15" };

    it("defaults and bounds limit, offset and organicOnly", () => {
      const parsed = analyticsReportBodySchema.parse(base);
      expect(parsed).toMatchObject({
        limit: 100,
        offset: 0,
        organicOnly: true,
      });
      expect(
        analyticsReportBodySchema.safeParse({ ...base, limit: 1000 }).success,
      ).toBe(true);
      expect(
        analyticsReportBodySchema.safeParse({ ...base, limit: 1001 }).success,
      ).toBe(false);
      expect(
        analyticsReportBodySchema.safeParse({ ...base, offset: -1 }).success,
      ).toBe(false);
      expect(
        analyticsReportBodySchema.safeParse({
          startDate: "2026-07-15",
          endDate: "2026-07-01",
        }).success,
      ).toBe(false);
    });
  });
});
