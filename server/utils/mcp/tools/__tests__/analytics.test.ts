import { beforeEach, describe, expect, it, vi } from "vitest";

import { ServiceError } from "#server/services/errors";

const mocks = vi.hoisted(() => ({
  runArchiveReport: vi.fn(),
  runAnalyticsReport: vi.fn(),
  mayConnectAnalytics: vi.fn(),
}));

vi.mock("#server/services/analytics/connect-access", () => ({
  mayConnectAnalytics: mocks.mayConnectAnalytics,
}));

vi.mock("#server/services/analytics/read", () => ({
  runArchiveReport: mocks.runArchiveReport,
}));
vi.mock("#server/services/analytics/reports", () => ({
  ANALYTICS_REPORT_KEYS: [
    "page_performance",
    "key_events",
    "acquisition",
    "ecommerce",
    "site_search",
    "audience",
    "measurement_health",
  ],
  REPORT_DEFAULT_LIMIT: 100,
  REPORT_MAX_LIMIT: 1000,
  runAnalyticsReport: mocks.runAnalyticsReport,
}));

const { rankheldAnalyticsReport, ANALYTICS_EXTERNAL_DATA_NOTICE } =
  await import("../analytics");

const auth = { userId: "u1" } as never;
const range = { from: "2026-07-01", to: "2026-07-14" };

describe("rankheld_analytics_report", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.mayConnectAnalytics.mockResolvedValue(true);
  });

  it.each([
    [true, "The Matomo token no longer works. Enter a new one."],
    [
      false,
      "The analytics connection has expired. Stored days stay readable through organic_summary and landing_pages.",
    ],
  ])(
    "asks for a new token only when the user may connect (%s)",
    async (may, message) => {
      mocks.mayConnectAnalytics.mockResolvedValue(may);
      mocks.runAnalyticsReport.mockRejectedValue(
        new ServiceError(
          422,
          "The Matomo token no longer works. Enter a new one.",
          { code: "analytics_reauth_required" },
        ),
      );

      const result = await rankheldAnalyticsReport(
        { project_cuid: "p1", report: "key_events", date_range: range },
        auth,
      );

      expect(result).toMatchObject({
        status: "analytics_reauth_required",
        message,
      });
    },
  );

  it("reads the archive reports from the archive, with the default limit", async () => {
    mocks.runArchiveReport.mockResolvedValue({ rows: [], total: 0 });
    const result = await rankheldAnalyticsReport(
      { project_cuid: "p1", report: "organic_summary", date_range: range },
      auth,
    );
    expect(mocks.runArchiveReport).toHaveBeenCalledWith(
      "u1",
      "p1",
      "organic_summary",
      { startDate: "2026-07-01", endDate: "2026-07-14", limit: 100, offset: 0 },
    );
    expect(mocks.runAnalyticsReport).not.toHaveBeenCalled();
    expect(result.externalDataNotice).toBe(ANALYTICS_EXTERNAL_DATA_NOTICE);
  });

  it("asks the live reports for organic traffic only and passes paging through", async () => {
    mocks.runAnalyticsReport.mockResolvedValue({ rows: [], total: 0 });
    await rankheldAnalyticsReport(
      {
        project_cuid: "p1",
        report: "acquisition",
        date_range: range,
        limit: 5000,
        offset: 20,
      },
      auth,
    );
    expect(mocks.runAnalyticsReport).toHaveBeenCalledWith(
      "u1",
      "p1",
      "acquisition",
      {
        startDate: "2026-07-01",
        endDate: "2026-07-14",
        limit: 1000,
        offset: 20,
        organicOnly: true,
      },
    );
  });

  it("answers an unconnected project with a status instead of an error", async () => {
    mocks.runAnalyticsReport.mockRejectedValue(
      new ServiceError(409, "Google Analytics is not connected", {
        code: "analytics_not_connected",
      }),
    );
    const result = await rankheldAnalyticsReport(
      { project_cuid: "p1", report: "acquisition", date_range: range },
      auth,
    );
    expect(result).toMatchObject({
      status: "analytics_not_connected",
      rows: [],
      total: 0,
    });
  });

  it("names the reports a source has when it lacks the asked one", async () => {
    mocks.runAnalyticsReport.mockRejectedValue(
      new ServiceError(422, "Matomo does not offer this report", {
        code: "analytics_report_not_supported",
        supportedReports: ["organic_summary", "landing_pages"],
      }),
    );
    const result = await rankheldAnalyticsReport(
      { project_cuid: "p1", report: "acquisition", date_range: range },
      auth,
    );
    expect(result).toMatchObject({
      status: "analytics_report_not_supported",
      rows: [],
      supportedReports: ["organic_summary", "landing_pages"],
    });
  });

  it("still throws ownership and quota errors", async () => {
    mocks.runAnalyticsReport.mockRejectedValue(
      new ServiceError(404, "Project not found"),
    );
    await expect(
      rankheldAnalyticsReport(
        { project_cuid: "p1", report: "acquisition", date_range: range },
        auth,
      ),
    ).rejects.toMatchObject({ statusCode: 404 });
    mocks.runAnalyticsReport.mockRejectedValue(
      new ServiceError(429, "quota", { code: "analytics_quota_exceeded" }),
    );
    await expect(
      rankheldAnalyticsReport(
        { project_cuid: "p1", report: "acquisition", date_range: range },
        auth,
      ),
    ).rejects.toMatchObject({ statusCode: 429 });
  });

  it("rejects a reversed range", async () => {
    await expect(
      rankheldAnalyticsReport(
        {
          project_cuid: "p1",
          report: "acquisition",
          date_range: { from: "2026-07-14", to: "2026-07-01" },
        },
        auth,
      ),
    ).rejects.toMatchObject({ statusCode: 400 });
  });
});
