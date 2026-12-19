import { beforeEach, describe, expect, it, vi } from "vitest";

import { BingClientError } from "#server/services/bing/errors";
import { wcfDate } from "#server/test/bing-fake-server";
import { createFakeBingTransport } from "#server/test/bing-fake-transport";

const mocks = vi.hoisted(() => ({
  findSite: vi.fn(),
  setSyncStatus: vi.fn(),
  insertRun: vi.fn(),
  finishRun: vi.fn(),
  pruneRuns: vi.fn(),
  pruneSubmissions: vi.fn(),
  upsertTraffic: vi.fn(),
  upsertQueries: vi.fn(),
  upsertPages: vi.fn(),
  linkPages: vi.fn(),
  upsertCrawl: vi.fn(),
  replaceIssues: vi.fn(),
  replaceLinks: vi.fn(),
  linkLinkPages: vi.fn(),
  markReauth: vi.fn(),
  publish: vi.fn(),
  findConnection: vi.fn(),
  refresh: vi.fn(),
  createTransportFor: vi.fn(),
}));

vi.mock("#server/infra/logger", () => {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return { componentLogger: () => log };
});
vi.mock("#server/repositories/sync-event.repo", () => ({}));
vi.mock("#server/infra/redis", () => ({ getRedis: vi.fn() }));
vi.mock("#server/repositories/bing-site.repo", () => ({
  findByIdWithConnection: mocks.findSite,
  setSyncStatus: mocks.setSyncStatus,
}));
vi.mock("#server/repositories/bing-connection.repo", () => ({
  findById: mocks.findConnection,
}));
vi.mock("#server/repositories/bing-sync-run.repo", () => ({
  insertRun: mocks.insertRun,
  finishRun: mocks.finishRun,
  pruneOlderThan: mocks.pruneRuns,
}));
vi.mock("#server/repositories/bing-url-submission.repo", () => ({
  pruneOlderThan: mocks.pruneSubmissions,
}));
vi.mock("#server/repositories/bing-traffic-daily.repo", () => ({
  upsertRows: mocks.upsertTraffic,
}));
vi.mock("#server/repositories/bing-query-weekly.repo", () => ({
  upsertRows: mocks.upsertQueries,
}));
vi.mock("#server/repositories/bing-page-weekly.repo", () => ({
  upsertRows: mocks.upsertPages,
  linkPageIds: mocks.linkPages,
}));
vi.mock("#server/repositories/bing-crawl-daily.repo", () => ({
  upsertRows: mocks.upsertCrawl,
}));
vi.mock("#server/repositories/bing-crawl-issue.repo", () => ({
  replaceSnapshot: mocks.replaceIssues,
}));
vi.mock("#server/repositories/bing-link-count.repo", () => ({
  replaceSnapshot: mocks.replaceLinks,
  linkPageIds: mocks.linkLinkPages,
}));
vi.mock("#server/services/bing/auth-expired-notification", () => ({
  markBingConnectionReauthRequired: mocks.markReauth,
}));
vi.mock("#server/services/bing/status", () => ({
  gateOfBingSite: (row: {
    connection: { reauthRequiredAt: Date | null } | null;
  }) =>
    !row.connection
      ? "missing"
      : row.connection.reauthRequiredAt
        ? "reauth"
        : "ok",
}));
vi.mock("#server/services/bing/token", () => ({
  refreshAccessToken: mocks.refresh,
  createBingTransportForConnection: mocks.createTransportFor,
}));
vi.mock("#server/services/events/project-events", async () => {
  const actual = await vi.importActual<
    typeof import("#server/services/events/project-events")
  >("#server/services/events/project-events");
  return { ...actual, publishProjectEvent: mocks.publish };
});

const { runBingSyncJob } = await import("../sync-job");

const NOW = new Date("2026-12-19T04:15:00.000Z");

function siteRow(reauthRequiredAt: Date | null = null) {
  return {
    site: { id: 5, projectId: 9, siteUrl: "https://example.com/" },
    connection: { id: 3, reauthRequiredAt },
  };
}

function fullData() {
  return {
    traffic: [
      {
        date: wcfDate("2026-12-01"),
        clicks: 4,
        impressions: 40,
      },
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
    ],
    pages: [
      {
        page: "https://example.com/a",
        date: wcfDate("2026-12-05"),
        clicks: 1,
        impressions: 10,
        avgClickPosition: 2,
        avgImpressionPosition: 5,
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
      { url: "https://example.com/x", httpCode: 404, issues: 8, inLinks: 2 },
    ],
    linkCountPages: [
      {
        links: [{ url: "https://example.com/a", count: 7 }],
        totalPages: 1,
      },
    ],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.findSite.mockResolvedValue(siteRow());
  mocks.insertRun.mockImplementation(async () => ({ id: Math.random() }));
  mocks.markReauth.mockResolvedValue(undefined);
  mocks.publish.mockResolvedValue(undefined);
});

const runOf = (dataset: string) =>
  mocks.insertRun.mock.calls.findIndex(([v]) => v.dataset === dataset);

describe("runBingSyncJob", () => {
  it("skips a site that is gone, belongs to another project, has no connection or needs a reconnect", async () => {
    mocks.findSite.mockResolvedValueOnce(null);
    expect(await runBingSyncJob("manual", { projectId: 9, siteId: 5 })).toEqual(
      { status: "skipped", reason: "site_missing" },
    );

    expect(
      await runBingSyncJob("manual", { projectId: 10, siteId: 5 }),
    ).toEqual({ status: "skipped", reason: "site_missing" });

    mocks.findSite.mockResolvedValueOnce({ ...siteRow(), connection: null });
    expect(await runBingSyncJob("manual", { projectId: 9, siteId: 5 })).toEqual(
      { status: "skipped", reason: "disconnected" },
    );

    mocks.findSite.mockResolvedValueOnce(siteRow(new Date()));
    expect(await runBingSyncJob("manual", { projectId: 9, siteId: 5 })).toEqual(
      { status: "skipped", reason: "reauth_required" },
    );
    expect(mocks.insertRun).not.toHaveBeenCalled();
    expect(mocks.setSyncStatus).not.toHaveBeenCalled();
  });

  it("runs the six datasets in order, each with its own run row, and writes mapped rows", async () => {
    const transport = createFakeBingTransport(fullData());

    const outcome = await runBingSyncJob(
      "connect",
      { projectId: 9, siteId: 5 },
      { transport, now: NOW, bullJobId: "job-1" },
    );

    expect(mocks.insertRun.mock.calls.map(([v]) => v.dataset)).toEqual([
      "traffic",
      "queries",
      "pages",
      "crawl",
      "issues",
      "links",
    ]);
    expect(mocks.insertRun.mock.calls[0]![0]).toMatchObject({
      projectBingSiteId: 5,
      trigger: "connect",
      bullJobId: "job-1",
    });
    expect(mocks.finishRun).toHaveBeenCalledTimes(6);
    expect(mocks.finishRun.mock.calls.every(([, v]) => v.status === "ok")).toBe(
      true,
    );

    expect(mocks.upsertTraffic).toHaveBeenCalledWith([
      { date: "2026-12-01", clicks: 4, impressions: 40, projectBingSiteId: 5 },
    ]);
    expect(mocks.upsertQueries.mock.calls[0]![0][0]).toMatchObject({
      projectBingSiteId: 5,
      periodDate: "2026-12-05",
      query: "bing seo",
      avgClickPosition: 3,
    });
    expect(mocks.upsertPages.mock.calls[0]![0][0]).toMatchObject({
      projectBingSiteId: 5,
      pageUrl: "https://example.com/a",
    });
    expect(mocks.linkPages).toHaveBeenCalledWith(5);
    expect(mocks.upsertCrawl.mock.calls[0]![0][0]).toMatchObject({
      projectBingSiteId: 5,
      date: "2026-12-01",
      crawledPages: 10,
    });
    expect(mocks.replaceIssues).toHaveBeenCalledWith(5, "2026-12-19", [
      {
        url: "https://example.com/x",
        httpCode: 404,
        issuesFlags: 8,
        inLinks: 2,
      },
    ]);
    expect(mocks.replaceLinks).toHaveBeenCalledWith(5, "2026-12-19", [
      { pageUrl: "https://example.com/a", linkCount: 7 },
    ]);
    expect(mocks.linkLinkPages).toHaveBeenCalledWith(5, "2026-12-19");

    expect(outcome).toMatchObject({
      status: "completed",
      result: { status: "ok", rowsWritten: 6 },
    });
    expect(mocks.setSyncStatus).toHaveBeenNthCalledWith(1, 5, {
      status: "running",
    });
    expect(mocks.setSyncStatus).toHaveBeenLastCalledWith(5, {
      status: "ok",
      error: null,
      at: NOW,
    });
    const event = mocks.publish.mock.calls[0]![1];
    expect(event.type).toBe("bing-sync-complete");
    expect(event.metadata).toMatchObject({
      kind: "connect",
      site_id: 5,
      datasets: { traffic: { status: "ok", rows: 1 } },
    });
  });

  it("leaves the other datasets alone when one fails and reports a partial run", async () => {
    const transport = createFakeBingTransport(fullData());
    transport.failNext(
      "getCrawlStats",
      new BingClientError("TRANSIENT", "GetCrawlStats"),
    );

    const outcome = await runBingSyncJob(
      "scheduled",
      { projectId: 9, siteId: 5 },
      { transport, now: NOW },
    );

    expect(outcome).toMatchObject({
      status: "completed",
      result: {
        status: "partial",
        datasets: {
          crawl: { status: "failed", errorCode: "TRANSIENT", rows: 0 },
          issues: { status: "ok" },
          links: { status: "ok" },
        },
      },
    });
    expect(mocks.upsertCrawl).not.toHaveBeenCalled();
    expect(mocks.replaceIssues).toHaveBeenCalled();
    expect(mocks.finishRun.mock.calls[runOf("crawl")]![1]).toMatchObject({
      status: "failed",
      errorCode: "TRANSIENT",
    });
    expect(mocks.setSyncStatus).toHaveBeenLastCalledWith(5, {
      status: "partial",
      error: "TRANSIENT",
      at: NOW,
    });
    expect(mocks.publish.mock.calls[0]![1].type).toBe("bing-sync-complete");
  });

  it("keeps the code of the failure and not its text, also for an unexpected error", async () => {
    const transport = createFakeBingTransport(fullData());
    mocks.upsertTraffic.mockRejectedValueOnce(new Error("secret db text"));

    await runBingSyncJob(
      "manual",
      { projectId: 9, siteId: 5 },
      { transport, now: NOW },
    );

    expect(mocks.finishRun.mock.calls[0]![1]).toEqual({
      status: "failed",
      errorCode: "UNKNOWN",
    });
    expect(JSON.stringify(mocks.setSyncStatus.mock.calls)).not.toContain(
      "secret db text",
    );
  });

  it("reports a failed run and a failed event when no dataset worked", async () => {
    const transport = createFakeBingTransport(fullData());
    for (const method of [
      "getRankAndTrafficStats",
      "getQueryStats",
      "getPageStats",
      "getCrawlStats",
      "getCrawlIssues",
      "getLinkCounts",
    ] as const) {
      transport.failNext(method, new BingClientError("SITE_NOT_FOUND", method));
    }

    const outcome = await runBingSyncJob(
      "manual",
      { projectId: 9, siteId: 5 },
      { transport, now: NOW },
    );

    expect(outcome).toMatchObject({
      status: "completed",
      result: { status: "failed" },
    });
    expect(mocks.setSyncStatus).toHaveBeenLastCalledWith(5, {
      status: "failed",
      error: "SITE_NOT_FOUND",
    });
    expect(mocks.publish.mock.calls[0]![1].type).toBe("bing-sync-failed");
  });

  it("retries a dataset once after an auth error and goes on when that works", async () => {
    const transport = createFakeBingTransport(fullData());
    transport.failNext(
      "getQueryStats",
      new BingClientError("AUTH_ERROR", "GetQueryStats"),
    );

    const outcome = await runBingSyncJob(
      "manual",
      { projectId: 9, siteId: 5 },
      { transport, now: NOW },
    );

    expect(outcome).toMatchObject({ result: { status: "ok" } });
    expect(
      transport.calls.filter((call) => call.method === "getQueryStats"),
    ).toHaveLength(2);
    expect(mocks.markReauth).not.toHaveBeenCalled();
  });

  it("flags the connection, stops and throws when the auth error comes back after a fresh token", async () => {
    const transport = createFakeBingTransport(fullData());
    const auth = new BingClientError("AUTH_ERROR", "GetQueryStats");
    transport.failNext("getQueryStats", auth);
    transport.failNext("getQueryStats", auth);

    await expect(
      runBingSyncJob(
        "scheduled",
        { projectId: 9, siteId: 5 },
        { transport, now: NOW },
      ),
    ).rejects.toBe(auth);

    expect(mocks.markReauth).toHaveBeenCalledWith(3);
    expect(mocks.setSyncStatus).toHaveBeenLastCalledWith(5, {
      status: "auth_expired",
      error: "AUTH_ERROR",
    });
    // The later datasets never started.
    expect(mocks.insertRun.mock.calls.map(([v]) => v.dataset)).toEqual([
      "traffic",
      "queries",
    ]);
    expect(mocks.finishRun.mock.calls[1]![1]).toMatchObject({
      status: "failed",
      errorCode: "AUTH_ERROR",
    });
    // History pruning belongs to a finished scheduled run.
    expect(mocks.pruneRuns).not.toHaveBeenCalled();
  });

  it("refreshes the token itself and builds a new transport for the retry", async () => {
    const first = createFakeBingTransport(fullData());
    const second = createFakeBingTransport(fullData());
    first.failNext(
      "getRankAndTrafficStats",
      new BingClientError("AUTH_ERROR", "GetRankAndTrafficStats"),
    );
    mocks.findConnection.mockResolvedValue({ id: 3 });
    mocks.createTransportFor.mockResolvedValueOnce(first);
    mocks.refresh.mockResolvedValue("fresh-token");
    const transportModule = await import("#server/services/bing/transport");
    const create = vi
      .spyOn(transportModule, "createBingTransport")
      .mockReturnValue(second);

    const outcome = await runBingSyncJob(
      "manual",
      { projectId: 9, siteId: 5 },
      { now: NOW },
    );

    expect(outcome).toMatchObject({ result: { status: "ok" } });
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith({
      accessToken: "fresh-token",
      connectionId: 3,
    });
    expect(second.calls.map((call) => call.method)).toContain(
      "getRankAndTrafficStats",
    );
    create.mockRestore();
  });

  it("stops on a rate limit, closes the books and throws for the queue to back off", async () => {
    const transport = createFakeBingTransport(fullData());
    const limited = new BingClientError("RATE_LIMIT", "GetPageStats");
    transport.failNext("getPageStats", limited);

    await expect(
      runBingSyncJob(
        "scheduled",
        { projectId: 9, siteId: 5 },
        { transport, now: NOW },
      ),
    ).rejects.toBe(limited);

    expect(mocks.insertRun.mock.calls.map(([v]) => v.dataset)).toEqual([
      "traffic",
      "queries",
      "pages",
    ]);
    expect(mocks.setSyncStatus).toHaveBeenLastCalledWith(5, {
      status: "partial",
      error: "RATE_LIMIT",
      at: NOW,
    });
    expect(mocks.publish).toHaveBeenCalledTimes(1);
    expect(mocks.markReauth).not.toHaveBeenCalled();
  });

  it("counts crawl issues beyond the daily cap and a truncated link list as skipped", async () => {
    const issues = Array.from({ length: 5002 }, (_, index) => ({
      url: `https://example.com/p${index}`,
      httpCode: 404,
      issues: 1,
      inLinks: 0,
    }));
    const transport = createFakeBingTransport({ ...fullData(), issues });

    const outcome = await runBingSyncJob(
      "manual",
      { projectId: 9, siteId: 5 },
      { transport, now: NOW },
    );

    expect(mocks.replaceIssues.mock.calls[0]![2]).toHaveLength(5000);
    expect(outcome).toMatchObject({
      result: { datasets: { issues: { rows: 5000, skipped: 2 } } },
    });
    expect(mocks.finishRun.mock.calls[runOf("issues")]![1]).toMatchObject({
      rowsWritten: 5000,
      rowsSkipped: 2,
    });
  });

  it("does not fail the pages dataset when linking pages fails", async () => {
    const transport = createFakeBingTransport(fullData());
    mocks.linkPages.mockRejectedValueOnce(new Error("lock timeout"));

    const outcome = await runBingSyncJob(
      "manual",
      { projectId: 9, siteId: 5 },
      { transport, now: NOW },
    );

    expect(outcome).toMatchObject({ result: { status: "ok" } });
  });

  it("prunes old runs and submission logs after a scheduled run only", async () => {
    const transport = createFakeBingTransport(fullData());

    await runBingSyncJob(
      "manual",
      { projectId: 9, siteId: 5 },
      { transport, now: NOW },
    );
    expect(mocks.pruneRuns).not.toHaveBeenCalled();

    await runBingSyncJob(
      "scheduled",
      { projectId: 9, siteId: 5 },
      { transport, now: NOW },
    );
    expect(mocks.pruneRuns).toHaveBeenCalledWith(
      new Date("2026-09-20T04:15:00.000Z"),
    );
    expect(mocks.pruneSubmissions).toHaveBeenCalledWith(
      new Date("2025-12-19T04:15:00.000Z"),
    );
  });

  it("uses the `schedule` trigger name of the run table for a scheduled run", async () => {
    await runBingSyncJob(
      "scheduled",
      { projectId: 9, siteId: 5 },
      { transport: createFakeBingTransport(fullData()), now: NOW },
    );
    expect(mocks.insertRun.mock.calls[0]![0].trigger).toBe("schedule");
  });
});
