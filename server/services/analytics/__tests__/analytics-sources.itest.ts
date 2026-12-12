import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import { asc, eq } from "drizzle-orm";

import { db } from "#server/db";
import { getRedis } from "#server/infra/redis";
import { __resetLoggerForTests } from "#server/infra/logger";
import {
  analyticsDaily,
  analyticsDailyLandingPage,
  analyticsTokenConnections,
  gscDailyQueryPage,
  projectAnalyticsSources,
} from "#server/db/schema.postgres";
import {
  fakeAnalyticsServer,
  FAKE_SITE_HOST,
  resetAnalyticsFakes,
  type FakeAnswer,
  type FakeDay,
  type FakeRequest,
  type FakeSourceOptions,
} from "#server/test/analytics-fake-server";
import { fakeMatomo } from "#server/test/analytics-fake-matomo";
import { fakePlausible } from "#server/test/analytics-fake-plausible";
import {
  FAKE_UMAMI_WEBSITE,
  fakeUmami,
} from "#server/test/analytics-fake-umami";
import {
  makeDaily,
  makeGscProperty,
  makePage,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, truncateAll } from "#server/test/harness";
import { captureLogs } from "#server/test/log-capture";
import { ServiceError } from "#server/services/errors";
import {
  connectAnalyticsSource,
  disconnectProjectAnalytics,
  getAnalyticsConnectionStatus,
  listConnectionSites,
} from "#server/services/analytics/connect";
import {
  computeProjectSearchOpportunities,
  getProjectSearchOpportunities,
} from "#server/services/performance/search-opportunities";
import type { McpRequestAuth } from "#server/utils/mcp/auth";
import { rankheldAnalyticsReport } from "#server/utils/mcp/tools/analytics";
import { runAnalyticsSyncJob } from "#server/services/analytics/jobs";
import {
  getAnalyticsSummary,
  getPageAnalytics,
  runArchiveReport,
} from "#server/services/analytics/read";
import {
  createTokenConnection,
  listTokenConnections,
  replaceConnectionToken,
} from "#server/services/analytics/token-connections";
import { publishProjectEvent } from "#server/services/events/project-events";
import { enqueueGaBackfill } from "#server/utils/ga-sync";
import {
  notifyGaAuthExpired,
  tokenNotificationKey,
} from "#server/workers/lib/ga-auth-expired-notification";
import type { AnalyticsTokenProviderId } from "~~/shared/utils/analytics-sources";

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
/** Recognisable anywhere it should not be. */
const TOKEN = "marker-token-9d41c6e0b7a25f38";

const PAGE_PATH = "/blog/post";

function days(): Record<string, FakeDay> {
  const day = (visits: number): FakeDay => ({
    visits,
    visitors: visits - 1,
    bounces: 2,
    conversions: 3,
    revenue: 12.5,
    pages: [
      { path: PAGE_PATH, visits: visits - 3, visitors: visits - 4, bounces: 1 },
      { path: "/unknown", visits: 3, visitors: 3, bounces: 1 },
    ],
  });
  return {
    // The oldest month of the backfill and two days of the nightly window.
    "2025-06-10": day(10),
    "2026-07-13": day(20),
    "2026-07-14": day(30),
  };
}

type SourceCase = {
  provider: AnalyticsTokenProviderId;
  name: string;
  baseUrl: string;
  siteId: string;
  timeZone?: string;
  engagementBasis: "bounce" | null;
  /** What a day and a landing page row hold for the second day above. */
  engaged: { day: number | null; page: number | null };
  keyEvents: number | null;
  revenue: number | null;
  fake: (options: FakeSourceOptions) => (request: FakeRequest) => FakeAnswer;
};

const CASES: SourceCase[] = [
  {
    provider: "matomo",
    name: "Matomo",
    baseUrl: "https://stats.example.test",
    siteId: "3",
    engagementBasis: "bounce",
    engaged: { day: 18, page: 16 },
    keyEvents: 3,
    revenue: 12.5,
    fake: fakeMatomo,
  },
  {
    provider: "plausible",
    name: "Plausible",
    baseUrl: "https://plausible.example.test",
    siteId: FAKE_SITE_HOST,
    engagementBasis: "bounce",
    // From the bounce rate in whole percent: 10 % of 20, 6 % of 17.
    engaged: { day: 18, page: 16 },
    keyEvents: null,
    revenue: null,
    fake: fakePlausible,
  },
  {
    provider: "umami",
    name: "Umami",
    baseUrl: "https://umami.example.test",
    siteId: FAKE_UMAMI_WEBSITE,
    timeZone: "Europe/Berlin",
    engagementBasis: null,
    engaged: { day: null, page: null },
    keyEvents: null,
    revenue: null,
    fake: fakeUmami,
  },
];

async function failureOf(work: Promise<unknown>): Promise<ServiceError> {
  try {
    await work;
  } catch (error) {
    expect(error).toBeInstanceOf(ServiceError);
    return error as ServiceError;
  }
  throw new Error("expected a ServiceError");
}

describeIntegration("analytics sources reached with a token", () => {
  let userId: string;
  let projectId: number;
  let projectCuid: string;
  let pageId: number;

  beforeEach(async () => {
    await truncateAll();
    vi.clearAllMocks();
    userId = (await makeUser()).id;
    const project = await makeProject({
      userId,
      rootUrl: `https://${FAKE_SITE_HOST}`,
    });
    projectId = project.id;
    projectCuid = project.cuid;
    pageId = (
      await makePage({
        projectId,
        url: `https://${FAKE_SITE_HOST}${PAGE_PATH}`,
      })
    ).id;
  });

  afterEach(() => {
    resetAnalyticsFakes();
    __resetLoggerForTests();
  });
  afterAll(async () => {
    await truncateAll();
  });

  describe.each(CASES)("$name", (source) => {
    const serve = (data = days(), token = TOKEN) =>
      fakeAnalyticsServer(source.fake({ token, days: data }));

    const createConnection = () =>
      createTokenConnection(userId, {
        provider: source.provider,
        hosting: "own",
        baseUrl: source.baseUrl,
        token: TOKEN,
        siteId: source.siteId,
      });

    const connect = (connectionId: number, replaceStoredData?: boolean) =>
      connectAnalyticsSource(userId, projectCuid, {
        provider: source.provider,
        connectionId,
        siteId: source.siteId,
        timeZone: source.timeZone,
        replaceStoredData,
      });

    const sync = async (kind: "backfill" | "incremental") => {
      const [row] = await db.select().from(projectAnalyticsSources);
      const outcome = await runAnalyticsSyncJob(
        kind,
        { analyticsSourceId: row!.id, projectId },
        { now: NOW },
      );
      expect(outcome.status).toBe("completed");
    };

    const storedDays = () =>
      db.select().from(analyticsDaily).orderBy(asc(analyticsDaily.date));
    const storedPages = () =>
      db
        .select()
        .from(analyticsDailyLandingPage)
        .orderBy(
          asc(analyticsDailyLandingPage.date),
          asc(analyticsDailyLandingPage.landingPath),
        );

    it("connects, backfills, reads and refreshes without ever showing the token", async () => {
      const logs = captureLogs();
      const server = serve();
      const created = await createConnection();
      expect(created.sites.map((site) => site.siteId)).toEqual([source.siteId]);
      const connected = await connect(created.id);
      expect(connected.provider).toBe(source.provider);
      await sync("backfill");

      const daily = await storedDays();
      expect(daily.map((row) => [row.date, row.sessions])).toEqual([
        ["2025-06-10", 10],
        ["2026-07-13", 20],
        ["2026-07-14", 30],
      ]);
      expect(daily[1]).toMatchObject({
        activeUsers: 19,
        engagedSessions: source.engaged.day,
        keyEvents: source.keyEvents,
        revenue: source.revenue,
      });
      const landing = await storedPages();
      expect(landing).toHaveLength(6);
      expect(
        landing.find(
          (row) => row.date === "2026-07-13" && row.pageId === pageId,
        ),
      ).toMatchObject({
        host: FAKE_SITE_HOST,
        landingPath: PAGE_PATH,
        sessions: 17,
        activeUsers: 16,
        engagedSessions: source.engaged.page,
        // No source of these reports conversions per page here.
        keyEvents: null,
        revenue: null,
      });

      const summary = await getAnalyticsSummary(userId, projectCuid, NOW);
      expect(summary).toMatchObject({
        provider: source.provider,
        providerName: source.name,
        siteName: expect.any(String),
        engagementBasis: source.engagementBasis,
        hasData: true,
      });
      if (!summary.hasData) throw new Error("no data");
      expect(summary.current.sessions).toBe(50);
      expect(summary.current.keyEvents).toBe(
        source.keyEvents === null ? null : source.keyEvents * 2,
      );
      expect(summary.current.revenue).toBe(
        source.revenue === null ? null : source.revenue * 2,
      );
      // 28 days before hold nothing: zero where measured, null where not.
      expect(summary.previous).toMatchObject({
        sessions: 0,
        keyEvents: source.keyEvents === null ? null : 0,
        engagementRate: null,
      });

      const range = { startDate: "2026-07-01", endDate: "2026-07-14" };
      const detail = await getPageAnalytics({
        projectId,
        pageIds: [pageId],
        range,
        comparisonRange: { startDate: "2026-06-01", endDate: "2026-06-14" },
      });
      expect(detail).toMatchObject({
        provider: source.provider,
        sessions: 44,
        keyEvents: null,
        revenue: null,
        comparison: { sessions: 0, keyEvents: null, revenue: null },
      });
      expect(detail!.engagementRate === null).toBe(
        source.engagementBasis === null,
      );

      const report = await runArchiveReport(
        userId,
        projectCuid,
        "landing_pages",
        { ...range, limit: 10, offset: 0 },
      );
      expect(report.rows).toHaveLength(2);
      for (const row of report.rows) {
        expect(row).toMatchObject({ keyEvents: null, revenue: null });
      }

      // The MCP tool answers from the same archive, null included.
      const auth = { userId } as McpRequestAuth;
      const viaMcp = await rankheldAnalyticsReport(
        {
          project_cuid: projectCuid,
          report: "organic_summary",
          date_range: { from: range.startDate, to: range.endDate },
        },
        auth,
      );
      expect(viaMcp).toMatchObject({
        provider: source.provider,
        engagementBasis: source.engagementBasis,
        summary: {
          sessions: 50,
          keyEvents: source.keyEvents === null ? null : source.keyEvents * 2,
          revenue: source.revenue === null ? null : source.revenue * 2,
        },
      });
      expect(
        await rankheldAnalyticsReport(
          {
            project_cuid: projectCuid,
            report: "acquisition",
            date_range: { from: range.startDate, to: range.endDate },
          },
          auth,
        ),
      ).toMatchObject({
        status: "analytics_report_not_supported",
        supportedReports: ["organic_summary", "landing_pages"],
      });

      // The nightly run refetches four days and replaces a changed one.
      const changed = days();
      changed["2026-07-14"]!.visits = 44;
      const nightly = serve(changed);
      await sync("incremental");
      const after = await storedDays();
      expect(after).toHaveLength(3);
      expect(after.at(-1)!.sessions).toBe(44);
      expect(nightly.requests.length).toBeGreaterThan(0);

      const status = await getAnalyticsConnectionStatus(userId, projectCuid);
      expect(status).toMatchObject({
        status: "ok",
        provider: source.provider,
        property: {
          siteId: source.siteId,
          unmatchedLandingPages: 1,
        },
      });

      // The token is in no address, answer, job, event, stored column or log.
      for (const request of [...server.requests, ...nightly.requests]) {
        expect(request.url.href).not.toContain(TOKEN);
      }
      const everything = JSON.stringify([
        created,
        connected,
        summary,
        detail,
        report,
        status,
        await listTokenConnections(userId),
        vi.mocked(enqueueGaBackfill).mock.calls,
        vi.mocked(publishProjectEvent).mock.calls,
        await db.select().from(analyticsTokenConnections),
        await db.select().from(projectAnalyticsSources),
        logs.lines,
      ]);
      expect(everything).not.toContain(TOKEN);
    });

    it("ranks pages by the best value the source measures", async () => {
      serve();
      await connect((await createConnection()).id);
      await sync("backfill");
      const gsc = await makeGscProperty({ projectId, userId });
      await makeDaily({ propertyId: gsc.id, date: "2026-07-14", clicks: 1 });
      await db.insert(gscDailyQueryPage).values({
        projectGscPropertyId: gsc.id,
        date: "2026-07-13",
        query: "q",
        pageUrl: `https://${FAKE_SITE_HOST}${PAGE_PATH}`,
        pageId,
        clicks: 1,
        impressions: 100,
        ctr: 0.01,
        position: 10,
        fetchedAt: NOW,
      });

      await computeProjectSearchOpportunities(projectId, NOW);
      const ranked = await getProjectSearchOpportunities(userId, projectCuid, {
        limit: 10,
        offset: 0,
        valueMissingOnly: false,
      });
      // Conversions per page are not measured, so the engagement rate is next
      // and the organic visits are last.
      const measuresEngagement = source.engagementBasis !== null;
      expect(ranked.valueBasis).toBe(
        measuresEngagement ? "engagement_rate" : "visits",
      );
      expect(ranked.rows).toHaveLength(1);
      expect(ranked.rows[0]).toMatchObject({ valueMissing: false });
      expect(ranked.rows[0]!.value.raw).toBeCloseTo(
        measuresEngagement ? (source.engaged.page! + 27 - 1) / 44 : 44,
        2,
      );
    });

    it("fetches the days an outage missed", async () => {
      serve();
      await connect((await createConnection()).id);
      await sync("backfill");
      await db
        .update(projectAnalyticsSources)
        .set({ lastSyncAt: new Date("2026-05-20T03:00:00Z") });

      const missed = days();
      missed["2026-05-18"] = missed["2026-07-14"]!;
      missed["2026-06-01"] = missed["2026-07-14"]!;
      serve(missed);
      await sync("incremental");

      expect((await storedDays()).map((row) => row.date)).toEqual([
        "2025-06-10",
        "2026-05-18",
        "2026-06-01",
        "2026-07-13",
        "2026-07-14",
      ]);
    });

    it("keeps or deletes the stored days on disconnect", async () => {
      serve();
      const created = await createConnection();
      await connect(created.id);
      await sync("backfill");

      await disconnectProjectAnalytics({
        userId,
        projectCuid,
        deleteData: false,
      });
      expect(await storedDays()).toHaveLength(3);
      // No project uses the token any more, so it is gone.
      expect(await db.select().from(analyticsTokenConnections)).toHaveLength(0);
      expect(
        await getAnalyticsConnectionStatus(userId, projectCuid),
      ).toMatchObject({ status: "missing" });

      // The same site goes on where it stopped.
      const again = await createConnection();
      await connect(again.id);
      expect(await storedDays()).toHaveLength(3);

      await disconnectProjectAnalytics({
        userId,
        projectCuid,
        deleteData: true,
      });
      expect(await storedDays()).toHaveLength(0);
      expect(await storedPages()).toHaveLength(0);
    });

    it("asks before the stored days of another source are replaced", async () => {
      serve();
      const created = await createConnection();
      await connect(created.id);
      await sync("backfill");
      await db.update(projectAnalyticsSources).set({ siteId: "another-site" });
      await db
        .update(projectAnalyticsSources)
        .set({ disconnectedAt: NOW, tokenConnectionId: null });

      const refused = await failureOf(connect(created.id));
      expect(refused.data).toMatchObject({ code: "analytics_data_exists" });
      await connect(created.id, true);
      expect(await storedDays()).toHaveLength(0);
    });

    it("refuses a wrong token, a private address, http and a redirect", async () => {
      const logs = captureLogs();
      serve(days(), "some-other-token");
      const wrong = await failureOf(createConnection());
      expect(wrong.data).toMatchObject({ code: "analytics_token_invalid" });
      // Neither the error nor a log line repeats what was entered.
      expect(
        JSON.stringify([wrong.message, wrong.data, logs.lines]),
      ).not.toContain(TOKEN);

      const privately = fakeAnalyticsServer(
        source.fake({ token: TOKEN, days: days() }),
        { address: "192.168.1.20" },
      );
      expect((await failureOf(createConnection())).data).toMatchObject({
        code: "analytics_base_url_not_allowed",
      });
      expect(privately.requests).toHaveLength(0);

      const plain = serve();
      const overHttp = createTokenConnection(userId, {
        provider: source.provider,
        hosting: "own",
        baseUrl: source.baseUrl.replace("https:", "http:"),
        token: TOKEN,
        siteId: source.siteId,
      });
      expect((await failureOf(overHttp)).data).toMatchObject({
        code: "analytics_base_url_not_allowed",
      });
      expect(plain.requests).toHaveLength(0);

      const redirecting = fakeAnalyticsServer(() => ({
        status: 301,
        headers: { location: "https://elsewhere.example.test/" },
      }));
      const redirected = await failureOf(createConnection());
      expect(redirected.data).toMatchObject({
        code: "analytics_base_url_redirects",
        targetHost: "elsewhere.example.test",
      });
      // The token went to the typed host only, once.
      expect(redirecting.requests.map((r) => r.url.host)).toEqual([
        new URL(source.baseUrl).host,
      ]);

      expect(await db.select().from(analyticsTokenConnections)).toHaveLength(0);
    });

    it("keeps one user's connection away from another", async () => {
      serve();
      const created = await createConnection();
      const stranger = (await makeUser()).id;
      const theirs = await makeProject({ userId: stranger });

      expect((await listTokenConnections(stranger)).connections).toEqual([]);
      // One after the other: a promise made early would reject unheard.
      for (const attempt of [
        () => listConnectionSites(stranger, created.id, source.provider),
        () =>
          connectAnalyticsSource(stranger, theirs.cuid, {
            provider: source.provider,
            connectionId: created.id,
            siteId: source.siteId,
            timeZone: source.timeZone,
          }),
        () => replaceConnectionToken(stranger, created.id, { token: TOKEN }),
      ]) {
        expect((await failureOf(attempt())).statusCode).toBe(404);
      }
      expect(await db.select().from(projectAnalyticsSources)).toHaveLength(0);
    });

    it("marks a refused token, mails once, and resumes with a new one", async () => {
      serve();
      const created = await createConnection();
      await connect(created.id);
      await sync("backfill");

      serve(days(), "rotated-token-value");
      await expect(sync("incremental")).rejects.toMatchObject({
        code: "AUTH_ERROR",
      });

      const [row] = await db.select().from(projectAnalyticsSources);
      // Ids start over with every truncate; the dedupe key outlives that.
      await getRedis().del(tokenNotificationKey(created.id));
      const sendEmail = vi.fn(async () => undefined);
      const notify = () =>
        notifyGaAuthExpired(
          {
            projectId,
            analyticsSourceId: row!.id,
            trigger: "ga-incremental",
          },
          { sendEmail: sendEmail as never },
        );
      expect(await notify()).toEqual({ status: "sent" });
      expect(await notify()).toMatchObject({ reason: "deduped" });
      expect(sendEmail).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(sendEmail.mock.calls)).toContain(source.name);
      expect(JSON.stringify(sendEmail.mock.calls)).not.toContain(TOKEN);
      expect(
        await getAnalyticsConnectionStatus(userId, projectCuid),
      ).toMatchObject({ status: "reauth" });

      vi.mocked(enqueueGaBackfill).mockClear();
      serve(days(), "rotated-token-value");
      await replaceConnectionToken(userId, created.id, {
        token: "rotated-token-value",
      });
      const [connection] = await db
        .select()
        .from(analyticsTokenConnections)
        .where(eq(analyticsTokenConnections.id, created.id));
      expect(connection!.reauthRequiredAt).toBeNull();
      expect(enqueueGaBackfill).toHaveBeenCalledTimes(1);
      await sync("backfill");
    });
  });

  it("fetches the whole history again when an Umami site gets another time zone", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: NOW });
    try {
      fakeAnalyticsServer(fakeUmami({ token: TOKEN, days: days() }));
      const created = await createTokenConnection(userId, {
        provider: "umami",
        hosting: "own",
        baseUrl: "https://umami.example.test",
        token: TOKEN,
      });
      const connect = (timeZone: string, reconnect?: boolean) =>
        connectAnalyticsSource(userId, projectCuid, {
          provider: "umami",
          connectionId: created.id,
          siteId: FAKE_UMAMI_WEBSITE,
          timeZone,
          reconnect,
        });
      const backfill = async () => {
        const [row] = await db.select().from(projectAnalyticsSources);
        await runAnalyticsSyncJob(
          "backfill",
          { analyticsSourceId: row!.id, projectId },
          { now: NOW },
        );
      };
      const stored = async () =>
        (
          await db
            .select()
            .from(analyticsDaily)
            .orderBy(asc(analyticsDaily.date))
        ).map((row) => [row.date, row.sessions]);

      await connect("Europe/Berlin");
      await backfill();
      // A day older than the backfill reaches: it cannot be fetched again.
      const [first] = await db.select().from(analyticsDaily).limit(1);
      await db
        .insert(analyticsDaily)
        .values({ ...first!, date: "2024-03-01", sessions: 7 });

      // The same zone keeps what is stored.
      await connect("Europe/Berlin", true);
      expect(await stored()).toHaveLength(4);

      const recut = days();
      recut["2025-06-10"]!.visits = 77;
      fakeAnalyticsServer(
        fakeUmami({ token: TOKEN, days: recut, timeZone: "Asia/Tokyo" }),
      );
      await connect("Asia/Tokyo", true);
      expect(await stored()).toEqual([["2024-03-01", 7]]);
      expect(await db.select().from(analyticsDailyLandingPage)).toEqual([]);

      await backfill();
      expect(await stored()).toEqual([
        ["2024-03-01", 7],
        ["2025-06-10", 77],
        ["2026-07-13", 20],
        ["2026-07-14", 30],
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("never stores Matomo's row of everything past its limit, and notes it", async () => {
    fakeAnalyticsServer(
      fakeMatomo({ token: TOKEN, days: days(), othersRow: true }),
    );
    const created = await createTokenConnection(userId, {
      provider: "matomo",
      hosting: "own",
      baseUrl: "https://stats.example.test",
      token: TOKEN,
    });
    await connectAnalyticsSource(userId, projectCuid, {
      provider: "matomo",
      connectionId: created.id,
      siteId: "3",
    });
    const [row] = await db.select().from(projectAnalyticsSources);
    await runAnalyticsSyncJob(
      "backfill",
      { analyticsSourceId: row!.id, projectId },
      { now: NOW },
    );

    const landing = await db.select().from(analyticsDailyLandingPage);
    expect(landing.map((r) => r.landingPath).sort()).toEqual(
      ["/blog/post", "/unknown"].flatMap((path) => [path, path, path]),
    );
    const [after] = await db.select().from(projectAnalyticsSources);
    expect(after!.lastSyncNotes).toMatchObject({ otherRow: true });
  });

  it("notes a Matomo that answers the organic segment with nothing", async () => {
    const server = fakeAnalyticsServer(
      fakeMatomo({
        token: TOKEN,
        days: {},
        allVisits: { "2025-09-03": 40, "2026-07-10": 12 },
      }),
    );
    const created = await createTokenConnection(userId, {
      provider: "matomo",
      hosting: "own",
      baseUrl: "https://stats.example.test",
      token: TOKEN,
    });
    await connectAnalyticsSource(userId, projectCuid, {
      provider: "matomo",
      connectionId: created.id,
      siteId: "3",
    });
    const [row] = await db.select().from(projectAnalyticsSources);
    await runAnalyticsSyncJob(
      "backfill",
      { analyticsSourceId: row!.id, projectId },
      { now: NOW },
    );

    const status = await getAnalyticsConnectionStatus(userId, projectCuid);
    expect(status.property!.lastSyncNotes).toMatchObject({
      segmentEmpty: true,
    });
    // Asked only until the first window with visits answered it.
    const unsegmented = server.requests.filter(
      (request) =>
        request.params.get("method") === "VisitsSummary.get" &&
        !request.params.has("segment"),
    );
    expect(unsegmented).toHaveLength(5);
  });

  it("lists the sites of the hosted Plausible and pages through answers", async () => {
    const server = fakeAnalyticsServer(
      fakePlausible({
        token: TOKEN,
        days: days(),
        pageSize: 1,
        rejectCombined: true,
      }),
    );
    const created = await createTokenConnection(userId, {
      provider: "plausible",
      hosting: "cloud",
      token: TOKEN,
    });
    expect(created).toMatchObject({
      hosting: "cloud",
      baseUrl: null,
      siteSelection: "list",
      sites: [{ siteId: FAKE_SITE_HOST, timeZone: "Europe/Berlin" }],
    });
    await connectAnalyticsSource(userId, projectCuid, {
      provider: "plausible",
      connectionId: created.id,
      siteId: FAKE_SITE_HOST,
    });
    const [row] = await db.select().from(projectAnalyticsSources);
    expect(row).toMatchObject({ baseUrl: null, timeZone: "Europe/Berlin" });
    await runAnalyticsSyncJob(
      "incremental",
      { analyticsSourceId: row!.id, projectId },
      { now: NOW },
    );
    await db.update(projectAnalyticsSources).set({ backfillStatus: "queued" });
    await runAnalyticsSyncJob(
      "backfill",
      { analyticsSourceId: row!.id, projectId },
      { now: NOW },
    );

    // Day and entry page are refused together, so every day is asked alone.
    expect(await db.select().from(analyticsDaily)).toHaveLength(3);
    expect(await db.select().from(analyticsDailyLandingPage)).toHaveLength(6);
    expect(new Set(server.requests.map((r) => r.url.host))).toEqual(
      new Set(["plausible.io"]),
    );
  });

  it("asks for a typed domain on an own Plausible and names a plan problem", async () => {
    fakeAnalyticsServer(fakePlausible({ token: TOKEN, days: days() }));
    const input = {
      provider: "plausible" as const,
      hosting: "own" as const,
      baseUrl: "https://plausible.example.test",
      token: TOKEN,
    };
    expect(
      (await failureOf(createTokenConnection(userId, input))).data,
    ).toMatchObject({ code: "analytics_site_required" });

    fakeAnalyticsServer(() => ({ status: 402 }));
    expect(
      (
        await failureOf(
          createTokenConnection(userId, {
            ...input,
            siteId: FAKE_SITE_HOST,
          }),
        )
      ).data,
    ).toMatchObject({ code: "analytics_plan_required" });
  });

  it("tells an old Umami, a bad key and a foreign website apart", async () => {
    const input = {
      provider: "umami" as const,
      hosting: "own" as const,
      baseUrl: "https://umami.example.test",
      token: TOKEN,
    };
    fakeAnalyticsServer(
      fakeUmami({ token: TOKEN, days: days(), tooOld: true }),
    );
    expect(
      (await failureOf(createTokenConnection(userId, input))).data,
    ).toMatchObject({ code: "analytics_version_unsupported" });

    const server = fakeAnalyticsServer(
      fakeUmami({ token: TOKEN, days: days() }),
    );
    const created = await createTokenConnection(userId, input);
    expect(created.sites).toMatchObject([
      { siteId: FAKE_UMAMI_WEBSITE, siteName: "Shop" },
    ]);
    // A website the key may not read is not a reason to ask for a new key.
    expect(
      (
        await failureOf(
          connectAnalyticsSource(userId, projectCuid, {
            provider: "umami",
            connectionId: created.id,
            siteId: "00000000-0000-4000-8000-000000000000",
            timeZone: "Europe/Berlin",
          }),
        )
      ).data,
    ).toMatchObject({ code: "analytics_property_not_accessible" });
    // The key is never part of the version probe.
    expect(
      server.requests
        .filter((r) => r.url.pathname.endsWith("/me/api-keys"))
        .map((r) => r.headers.authorization),
    ).toEqual([]);
    const [connection] = await db.select().from(analyticsTokenConnections);
    expect(connection!.reauthRequiredAt).toBeNull();
  });
});
