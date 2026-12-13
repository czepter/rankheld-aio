import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { EventHandler } from "h3";

import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";

const mocks = vi.hoisted(() => ({
  summary: vi.fn(),
  events: vi.fn(),
  archive: vi.fn(),
  live: vi.fn(),
}));

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));
vi.mock("#server/services/projects/ownership", () => ({
  requireOwnedProject: vi.fn(),
}));
vi.mock("#server/services/analytics/read", () => ({
  ARCHIVE_REPORT_KEYS: ["organic_summary", "landing_pages"],
  getAnalyticsSummary: mocks.summary,
  listAnalyticsSyncEvents: mocks.events,
  runArchiveReport: mocks.archive,
}));
vi.mock("#server/services/analytics/reports", () => ({
  ANALYTICS_REPORT_KEYS: ["key_events"],
  REPORT_DEFAULT_LIMIT: 100,
  REPORT_MAX_LIMIT: 1000,
  runAnalyticsReport: mocks.live,
}));

const params = { cuid: "p1" };

describe("routes the analytics screens read", () => {
  let summary: EventHandler;
  let events: EventHandler;
  let report: EventHandler;

  beforeAll(async () => {
    installNitroGlobals();
    summary = (await import("../[cuid]/analytics/summary.get")).default;
    events = (await import("../[cuid]/analytics/events.get")).default;
    report = (await import("../[cuid]/analytics/reports/[report].post"))
      .default;
  });
  beforeEach(async () => {
    vi.clearAllMocks();
    await mockSession("u1");
  });

  it("takes 28, 91 or 365 days for the summary", async () => {
    await callEndpoint(summary, { params });
    await callEndpoint(summary, { params, query: { days: "365" } });

    expect(mocks.summary.mock.calls.map((call) => call[3])).toEqual([28, 365]);
    await expect(
      callEndpoint(summary, { params, query: { days: "30" } }),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it("pages the fetches, five at first", async () => {
    await callEndpoint(events, { params });

    expect(mocks.events).toHaveBeenCalledWith("u1", "p1", { limit: 5 });
  });

  it("reads landing pages from the archive, not from Google", async () => {
    await callEndpoint(report, {
      params: { ...params, report: "landing_pages" },
      body: { startDate: "2026-01-01", endDate: "2026-01-28", limit: 5 },
    });

    expect(mocks.archive).toHaveBeenCalledWith(
      "u1",
      "p1",
      "landing_pages",
      expect.objectContaining({ limit: 5, offset: 0 }),
    );
    expect(mocks.live).not.toHaveBeenCalled();
  });

  it("needs a session", async () => {
    await mockSession(null);

    await expect(callEndpoint(events, { params })).rejects.toMatchObject({
      statusCode: 401,
    });
  });
});
