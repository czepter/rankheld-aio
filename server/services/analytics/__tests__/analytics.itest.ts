import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import { and, asc, eq, sql } from "drizzle-orm";

import { db } from "#server/db";
import {
  gaConnections,
  analyticsDaily,
  analyticsDailyLandingPage,
  projectAnalyticsSources,
} from "#server/db/schema.postgres";
import { describeIntegration, truncateAll } from "#server/test/harness";
import {
  makeGscProperty,
  makePage,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { ServiceError } from "#server/services/errors";
import {
  completeGaOauth,
  connectAnalyticsSource,
  disconnectProjectAnalytics,
} from "#server/services/analytics/connect";
import {
  requeueGaBackfill,
  shouldRequeueBackfill,
  runAnalyticsSyncJob,
} from "#server/services/analytics/jobs";
import { enqueueGaBackfill } from "#server/utils/ga-sync";
import { getAnalyticsGate } from "#server/services/analytics/gate";
import { updateInstanceSettings } from "#server/services/settings/instance-settings";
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
import { pruneAllAbandonedGaConnections } from "#server/services/analytics/grants";
import { analyticsReportBodySchema } from "#server/utils/ga-input";

vi.mock("#server/utils/ga-sync", () => ({
  enqueueGaBackfill: vi.fn(),
  enqueueGaIncremental: vi.fn(),
}));

const oauthState = vi.hoisted(() => ({ projectCuid: "" }));

vi.mock("#server/utils/ga-oauth", () => ({
  getGaOAuthClient: async () => ({
    getToken: async () => ({
      tokens: {
        access_token: "access",
        refresh_token: "refresh",
        scope: "https://www.googleapis.com/auth/userinfo.email",
      },
    }),
  }),
  verifyGaOAuthState: () => ({ projectCuid: oauthState.projectCuid }),
  createGaOAuthState: () => "state",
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
  /** Landing paths Google leaves out of the answer. */
  omitLanding?: Set<string>;
  thresholded?: boolean;
  /** Fails with this error on the n-th report request (1-based). */
  failOnCall?: number;
};

function gaDateToIso(value: string) {
  return `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`;
}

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
      if (options.failOnCall && requests.length === options.failOnCall) {
        throw new GaClientError("boom", "QUERY_ERROR");
      }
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
          const landingRows = [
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
          ];
          rows.push(
            ...landingRows.filter(
              (row) =>
                !options.omitLanding?.has(
                  `${gaDateToIso(row.dimensions[0]!)}${row.dimensions[2]!.split("?")[0]}`,
                ),
            ),
          );
        }
      }
      return {
        rows,
        rowCount: rows.length,
        totals: null,
        metadata: {
          sampled: false,
          thresholded: options.thresholded ?? true,
          otherRow: false,
        },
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
    // Open for everyone; the closed test is asked about on its own below.
    await updateInstanceSettings(userId, {
      "analytics.connectForEveryone": true,
    });
    const project = await makeProject({ userId });
    projectId = project.id;
    projectCuid = project.cuid;
    oauthState.projectCuid = project.cuid;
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
      .insert(projectAnalyticsSources)
      .values({
        projectId,
        gaConnectionId: connectionId,
        provider: "google",
        siteId: "123456",
        siteName: "Example GA4",
      })
      .returning({ id: projectAnalyticsSources.id });
    propertyRowId = property!.id;
  });

  afterEach(() => {
    __setGaTransportFactoryForTests();
  });

  afterAll(async () => {
    await truncateAll();
  });

  async function backfill(fake = fakeTransport()) {
    const outcome = await runAnalyticsSyncJob(
      "backfill",
      { analyticsSourceId: propertyRowId, projectId },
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
      .from(analyticsDaily)
      .where(eq(analyticsDaily.analyticsSourceId, propertyRowId));
    expect(count).toBe(expectedDays);
    expect(expectedDays).toBeGreaterThan(14 * 28);

    // `/blog/post?a=2` and `/blog/post` fold into one stored row; the case of
    // a path is kept, only the matching ignores it.
    const matched = await db
      .select()
      .from(analyticsDailyLandingPage)
      .where(
        and(
          eq(analyticsDailyLandingPage.analyticsSourceId, propertyRowId),
          eq(analyticsDailyLandingPage.date, "2026-07-15"),
        ),
      )
      .orderBy(asc(analyticsDailyLandingPage.landingPath));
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
      .from(projectAnalyticsSources)
      .where(eq(projectAnalyticsSources.id, propertyRowId));
    expect(property!.backfillStatus).toBe("completed");
    expect(property!.lastSyncNotes).toMatchObject({ thresholded: true });
  });

  it("refetches exactly the last four days and updates changed values in place", async () => {
    await backfill();

    const fake = fakeTransport({
      sessionsOf: (day) => (day === "2026-07-13" ? 96 : 16),
      skipDates: new Set(["2026-07-12"]),
    });
    const outcome = await runAnalyticsSyncJob(
      "incremental",
      { analyticsSourceId: propertyRowId, projectId },
      { transport: fake.transport, now: NOW },
    );
    expect(outcome.status).toBe("completed");

    for (const request of fake.requests) {
      expect(request.startDate).toBe("2026-07-12");
      expect(request.endDate).toBe("2026-07-15");
    }

    const rows = await db
      .select()
      .from(analyticsDaily)
      .where(eq(analyticsDaily.analyticsSourceId, propertyRowId));
    const byDate = new Map(rows.map((row) => [row.date, row.sessions]));
    expect(byDate.get("2026-07-13")).toBe(96);
    // A day Google no longer reports inside the window is dropped.
    expect(byDate.has("2026-07-12")).toBe(false);
    // Older days are not touched.
    expect(byDate.get("2026-07-11")).toBe(16);
  });

  it("skips the incremental run while the backfill is pending", async () => {
    const fake = fakeTransport();
    const outcome = await runAnalyticsSyncJob(
      "incremental",
      { analyticsSourceId: propertyRowId, projectId },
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
      analyticsSourceId: propertyRowId,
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
      await runAnalyticsSyncJob(
        "backfill",
        { analyticsSourceId: propertyRowId, projectId },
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
      .from(projectAnalyticsSources)
      .where(eq(projectAnalyticsSources.id, propertyRowId));
    expect(kept!.disconnectedAt).not.toBeNull();
    expect(kept!.gaConnectionId).toBeNull();
    const [{ count }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(analyticsDaily)
      .where(eq(analyticsDaily.analyticsSourceId, propertyRowId));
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
        .from(analyticsDaily)
        .where(eq(analyticsDaily.analyticsSourceId, propertyRowId)),
    ).toHaveLength(0);
    expect(
      await db
        .select()
        .from(projectAnalyticsSources)
        .where(eq(projectAnalyticsSources.id, propertyRowId)),
    ).toHaveLength(0);
  });

  it("refuses to connect a second time unless reconnecting the same property", async () => {
    const fake = fakeTransport();
    __setGaTransportFactoryForTests(async () => fake.transport);

    await expect(
      connectAnalyticsSource(userId, projectCuid, {
        gaConnectionId: connectionId,
        propertyId: "123456",
      }),
    ).rejects.toMatchObject({
      statusCode: 409,
      data: { code: "analytics_already_connected" },
    });
    await expect(
      connectAnalyticsSource(userId, projectCuid, {
        gaConnectionId: connectionId,
        propertyId: "999",
        reconnect: true,
      }),
    ).rejects.toMatchObject({
      statusCode: 409,
      data: { code: "analytics_property_change" },
    });
    await expect(
      connectAnalyticsSource(userId, projectCuid, {
        gaConnectionId: connectionId + 1000,
        propertyId: "123456",
      }),
    ).rejects.toBeInstanceOf(ServiceError);
  });

  it("connects nothing for a tester while only admins may, and keeps what runs", async () => {
    const fake = fakeTransport();
    __setGaTransportFactoryForTests(async () => fake.transport);
    await updateInstanceSettings(userId, {
      "analytics.connectForEveryone": false,
    });
    const refused = {
      statusCode: 403,
      data: { code: "analytics_connect_disabled" },
    };

    // A state issued before the switch was turned off stores nothing.
    await expect(
      completeGaOauth(userId, "state", "code", "a@b.c"),
    ).rejects.toMatchObject(refused);
    expect(await connectionIds()).toEqual([connectionId]);

    const other = await makeProject({ userId });
    await expect(
      connectAnalyticsSource(userId, other.cuid, {
        gaConnectionId: connectionId,
        propertyId: "123456",
      }),
    ).rejects.toMatchObject(refused);
    expect(
      await db
        .select()
        .from(projectAnalyticsSources)
        .where(eq(projectAnalyticsSources.projectId, other.id)),
    ).toEqual([]);

    // "Erneut abrufen" of the connected source goes on.
    await connectAnalyticsSource(userId, projectCuid, {
      gaConnectionId: connectionId,
      propertyId: "123456",
      reconnect: true,
    });

    await disconnectProjectAnalytics({
      userId,
      projectCuid,
      deleteData: false,
    });
    await expect(
      connectAnalyticsSource(userId, projectCuid, {
        gaConnectionId: connectionId,
        propertyId: "123456",
        reconnect: true,
      }),
    ).rejects.toMatchObject(refused);
  });

  async function addConnection(ownerId = userId, createdAt: Date = new Date()) {
    const [row] = await db
      .insert(gaConnections)
      .values({
        userId: ownerId,
        googleAccountEmail: "ga@example.com",
        accessTokenEncrypted: "enc-access",
        refreshTokenEncrypted: "enc-refresh",
        scopes: ["https://www.googleapis.com/auth/analytics.readonly"],
        expiresAt: new Date(NOW.getTime() + 3_600_000),
        createdAt,
      })
      .returning({ id: gaConnections.id });
    return row!.id;
  }

  async function connectionIds() {
    const rows = await db.select({ id: gaConnections.id }).from(gaConnections);
    return rows.map((row) => row.id).sort((a, b) => a - b);
  }

  describe("revoking the Google grant", () => {
    it("does not revoke while the user still has Search Console connected", async () => {
      const fake = fakeTransport();
      __setGaTransportFactoryForTests(async () => fake.transport);
      await makeGscProperty({ projectId, userId });

      const result = await disconnectProjectAnalytics({
        userId,
        projectCuid,
        deleteData: false,
      });

      expect(fake.revoke).not.toHaveBeenCalled();
      expect(result).toMatchObject({ deletedConnection: true, revoked: false });
      // The tokens are gone locally all the same.
      expect(await connectionIds()).toEqual([]);
    });

    it("does not revoke while another analytics connection is in use", async () => {
      const fake = fakeTransport();
      __setGaTransportFactoryForTests(async () => fake.transport);
      const otherProject = await makeProject({ userId });
      const otherConnection = await addConnection();
      await db.insert(projectAnalyticsSources).values({
        projectId: otherProject.id,
        gaConnectionId: otherConnection,
        provider: "google",
        siteId: "777",
        siteName: "Other",
      });

      await disconnectProjectAnalytics({
        userId,
        projectCuid,
        deleteData: true,
      });

      expect(fake.revoke).not.toHaveBeenCalled();
      expect(await connectionIds()).toEqual([otherConnection]);
    });

    it("revokes when nothing else of the user depends on the grant", async () => {
      const fake = fakeTransport();
      __setGaTransportFactoryForTests(async () => fake.transport);
      const result = await disconnectProjectAnalytics({
        userId,
        projectCuid,
        deleteData: true,
      });
      expect(fake.revoke).toHaveBeenCalledTimes(1);
      expect(result.revoked).toBe(true);
    });

    it("keeps a connection that a second project of the user still uses", async () => {
      const fake = fakeTransport();
      __setGaTransportFactoryForTests(async () => fake.transport);
      const otherProject = await makeProject({ userId });
      await db.insert(projectAnalyticsSources).values({
        projectId: otherProject.id,
        gaConnectionId: connectionId,
        provider: "google",
        siteId: "888",
        siteName: "Shared",
      });

      const result = await disconnectProjectAnalytics({
        userId,
        projectCuid,
        deleteData: true,
      });

      expect(result).toMatchObject({
        deletedConnection: false,
        revoked: false,
      });
      expect(fake.revoke).not.toHaveBeenCalled();
      expect(await connectionIds()).toEqual([connectionId]);
    });

    it("on a missing analytics scope revokes the received token only when allowed", async () => {
      const fake = fakeTransport();
      __setGaTransportFactoryForTests(async () => fake.transport);
      // The other connection of the user is in use: no revoke.
      const outcome = await completeGaOauth(userId, "state", "code", "a@b.c");
      expect(outcome.kind).toBe("missing-scope");
      expect(fake.revoke).not.toHaveBeenCalled();

      // Nothing depends on the grant any more: the unused token is revoked.
      await db.delete(projectAnalyticsSources);
      await db.delete(gaConnections);
      await completeGaOauth(userId, "state", "code", "a@b.c");
      expect(fake.revoke).toHaveBeenCalledTimes(1);
      // And nothing was stored.
      expect(await connectionIds()).toEqual([]);
    });
  });

  describe("nightly sweep", () => {
    it("deletes unused consents older than an hour for every user and keeps the rest", async () => {
      const fake = fakeTransport();
      await backfill(fake);
      __setGaTransportFactoryForTests(async () => fake.transport);
      const other = await makeUser();
      const old = new Date(NOW.getTime() - 3 * 3_600_000);
      await addConnection(userId, old);
      await addConnection(other.id, old);
      const waiting = await addConnection(other.id, NOW);
      const before = await connectionIds();

      expect(await pruneAllAbandonedGaConnections(NOW)).toBe(2);

      const left = await connectionIds();
      expect(left).toHaveLength(before.length - 2);
      expect(left).toContain(waiting);
      // One user has a connection in use, the other one waiting for a
      // property: ending the grant would take it with it.
      expect(fake.revoke).not.toHaveBeenCalled();
    });
  });

  describe("reconnecting", () => {
    it("deletes the replaced and the abandoned connections and keeps the data", async () => {
      const fake = fakeTransport();
      await backfill(fake);
      __setGaTransportFactoryForTests(async () => fake.transport);

      const abandoned = await addConnection(
        userId,
        new Date(NOW.getTime() - 3 * 3_600_000),
      );
      const waiting = await addConnection(userId, new Date());
      const fresh = await addConnection();

      await connectAnalyticsSource(userId, projectCuid, {
        gaConnectionId: fresh,
        propertyId: "123456",
        reconnect: true,
      });

      // The consent the property used before and the abandoned one are gone;
      // the one the user is still choosing a property for stays.
      expect(await connectionIds()).toEqual([waiting, fresh]);
      expect(fake.revoke).not.toHaveBeenCalled();
      const [{ count }] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(analyticsDaily)
        .where(eq(analyticsDaily.analyticsSourceId, propertyRowId));
      expect(count).toBeGreaterThan(0);
      expect(abandoned).not.toBe(fresh);
      expect(vi.mocked(enqueueGaBackfill)).toHaveBeenCalled();
    });

    it("then backfills only the months that are missing", async () => {
      await backfill();
      await db
        .update(projectAnalyticsSources)
        .set({ backfillStatus: "queued" })
        .where(eq(projectAnalyticsSources.id, propertyRowId));

      const again = fakeTransport();
      await runAnalyticsSyncJob(
        "backfill",
        { analyticsSourceId: propertyRowId, projectId },
        { transport: again.transport, now: NOW },
      );

      // Data ends on 2026-07-15, so only July is fetched again.
      expect(again.requests.length).toBeGreaterThan(0);
      for (const request of again.requests) {
        expect(request.startDate).toBe("2026-07-01");
      }
    });
  });

  describe("recovering a backfill", () => {
    it("resumes from the last stored month after a failure", async () => {
      const failing = fakeTransport({ failOnCall: 7 });
      await expect(
        runAnalyticsSyncJob(
          "backfill",
          { analyticsSourceId: propertyRowId, projectId },
          { transport: failing.transport, now: NOW },
        ),
      ).rejects.toThrow("boom");

      const [failed] = await db
        .select()
        .from(projectAnalyticsSources)
        .where(eq(projectAnalyticsSources.id, propertyRowId));
      expect(failed!.backfillStatus).toBe("failed");
      expect(shouldRequeueBackfill(failed!, new Date())).toBe(true);

      // The nightly run queues it again.
      await requeueGaBackfill({ id: propertyRowId, projectId });
      expect(vi.mocked(enqueueGaBackfill)).toHaveBeenCalledWith({
        analyticsSourceId: propertyRowId,
        projectId,
      });
      const [queued] = await db
        .select()
        .from(projectAnalyticsSources)
        .where(eq(projectAnalyticsSources.id, propertyRowId));
      expect(queued!.backfillStatus).toBe("queued");

      const windows = backfillWindows(NOW, 14);
      const resumed = fakeTransport();
      const outcome = await runAnalyticsSyncJob(
        "backfill",
        { analyticsSourceId: propertyRowId, projectId },
        { transport: resumed.transport, now: NOW },
      );
      expect(outcome.status).toBe("completed");
      // Three months were stored before the failure; the third is fetched again.
      expect(resumed.requests[0]!.startDate).toBe(windows[2]!.from);
      expect(resumed.requests.length).toBeLessThan(windows.length * 2);

      const [{ count }] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(analyticsDaily)
        .where(eq(analyticsDaily.analyticsSourceId, propertyRowId));
      expect(count).toBe(eachDay(windows[0]!.from, windows.at(-1)!.to).length);
    });

    it("treats a stale queued backfill as lost and a fresh one as running", () => {
      const now = new Date("2026-07-15T12:00:00Z");
      const ago = (hours: number) =>
        new Date(now.getTime() - hours * 3_600_000);
      expect(
        shouldRequeueBackfill(
          { backfillStatus: "queued", updatedAt: ago(0.2) },
          now,
        ),
      ).toBe(false);
      expect(
        shouldRequeueBackfill(
          { backfillStatus: "queued", updatedAt: ago(2) },
          now,
        ),
      ).toBe(true);
      expect(
        shouldRequeueBackfill(
          { backfillStatus: "running", updatedAt: ago(2) },
          now,
        ),
      ).toBe(false);
      expect(
        shouldRequeueBackfill(
          { backfillStatus: "running", updatedAt: ago(4) },
          now,
        ),
      ).toBe(true);
      expect(
        shouldRequeueBackfill(
          { backfillStatus: "completed", updatedAt: ago(99) },
          now,
        ),
      ).toBe(false);
    });
  });

  describe("incremental runs", () => {
    it("deletes landing page rows Google no longer returns for a refetched day", async () => {
      await backfill();
      const fake = fakeTransport({
        omitLanding: new Set(["2026-07-14/unknown"]),
      });
      await runAnalyticsSyncJob(
        "incremental",
        { analyticsSourceId: propertyRowId, projectId },
        { transport: fake.transport, now: NOW },
      );
      const rows = await db
        .select()
        .from(analyticsDailyLandingPage)
        .where(
          and(
            eq(analyticsDailyLandingPage.analyticsSourceId, propertyRowId),
            eq(analyticsDailyLandingPage.landingPath, "/unknown"),
          ),
        );
      const dates = new Set(rows.map((row) => row.date));
      expect(dates.has("2026-07-14")).toBe(false);
      expect(dates.has("2026-07-13")).toBe(true);
      // Outside the refetched window nothing is removed.
      expect(dates.has("2026-07-10")).toBe(true);
    });

    it("goes back to the last successful run after an outage", async () => {
      await backfill();
      await db
        .update(projectAnalyticsSources)
        .set({ lastSyncAt: new Date("2026-05-20T03:00:00Z") })
        .where(eq(projectAnalyticsSources.id, propertyRowId));
      const fake = fakeTransport();
      await runAnalyticsSyncJob(
        "incremental",
        { analyticsSourceId: propertyRowId, projectId },
        { transport: fake.transport, now: NOW },
      );
      expect([
        ...new Set(fake.requests.map((r) => `${r.startDate}..${r.endDate}`)),
      ]).toEqual([
        "2026-05-17..2026-05-31",
        "2026-06-01..2026-06-30",
        "2026-07-01..2026-07-15",
      ]);
    });

    it("keeps the thresholding flag the backfill found", async () => {
      await backfill(fakeTransport({ thresholded: true }));
      await runAnalyticsSyncJob(
        "incremental",
        { analyticsSourceId: propertyRowId, projectId },
        {
          transport: fakeTransport({ thresholded: false }).transport,
          now: NOW,
        },
      );
      const [property] = await db
        .select()
        .from(projectAnalyticsSources)
        .where(eq(projectAnalyticsSources.id, propertyRowId));
      expect(property!.lastSyncNotes).toMatchObject({ thresholded: true });
    });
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
        data: {
          code: "analytics_quota_exceeded",
          messages: {
            de: "Analytics-Kontingent erreicht, bitte später erneut",
          },
        },
      });
    });

    it("tells our own limiter apart from Google's quota", async () => {
      const fake = fakeTransport();
      __setGaTransportFactoryForTests(async () => fake.transport);
      await expect(
        runAnalyticsReport(userId, projectCuid, "acquisition", params, {
          cache: memoryCache(),
          limiter: async () => ({ allowed: false, resetAt: 0 }),
        }),
      ).rejects.toMatchObject({
        statusCode: 429,
        data: { code: "analytics_rate_limited" },
      });
      expect(fake.requests).toHaveLength(0);
    });

    it("keys the cache by the property row of the project", async () => {
      const fake = fakeTransport();
      __setGaTransportFactoryForTests(async () => fake.transport);
      const keys: string[] = [];
      const cache: ReportCache = {
        async get() {
          return null;
        },
        async set(key) {
          keys.push(key);
        },
      };
      await runAnalyticsReport(
        userId,
        projectCuid,
        "page_performance",
        params,
        { cache, limiter },
      );
      expect(keys.length).toBeGreaterThan(0);
      for (const key of keys) {
        expect(key.startsWith(`ga:report:${propertyRowId}:`)).toBe(true);
        expect(key).not.toContain("123456");
      }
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
