import { beforeEach, describe, expect, it, vi } from "vitest";

import { ServiceError } from "#server/services/errors";
import {
  getProjectStrikingDistance,
  getStrikingDistanceQueryDetail,
} from "#server/services/performance/striking-distance";

const mocks = vi.hoisted(() => ({
  requireOwnedProject: vi.fn(),
  findByProjectIds: vi.fn(),
  latestDateInRange: vi.fn(),
  strikingDistanceQueries: vi.fn(),
  aggregatedQueryPagesByQueries: vi.fn(),
  queryDetailTrendRows: vi.fn(),
  cuidsByNormalizedQueries: vi.fn(),
  resolveBrandScope: vi.fn(),
  findSource: vi.fn(),
  landingPathTotalsInRange: vi.fn(),
  loadTrackedMarkets: vi.fn(),
  serpPositionsOf: vi.fn(),
}));

vi.mock("#server/services/projects/ownership", () => ({
  requireOwnedProject: mocks.requireOwnedProject,
}));
// The brand service reaches the database through its repositories; this test
// does not exercise the brand filter, so the scope is stubbed.
vi.mock("#server/services/gsc/brand", () => ({
  resolveBrandScope: mocks.resolveBrandScope,
}));
vi.mock("#server/repositories/gsc-property.repo", () => ({
  findByProjectIds: mocks.findByProjectIds,
}));
vi.mock("#server/repositories/gsc-daily.repo", () => ({
  latestDateInRange: mocks.latestDateInRange,
}));
vi.mock("#server/repositories/query-insights.repo", () => ({
  strikingDistanceQueries: mocks.strikingDistanceQueries,
}));
vi.mock("#server/repositories/gsc-daily-query.repo", () => ({
  aggregatedQueryPagesByQueries: mocks.aggregatedQueryPagesByQueries,
  queryDetailTrendRows: mocks.queryDetailTrendRows,
}));
vi.mock("#server/repositories/keyword-query.repo", () => ({
  cuidsByNormalizedQueries: mocks.cuidsByNormalizedQueries,
}));
vi.mock("#server/repositories/analytics-source.repo", () => ({
  findByProjectIdWithConnection: mocks.findSource,
}));
vi.mock("#server/repositories/analytics-daily.repo", () => ({
  landingPathTotalsInRange: mocks.landingPathTotalsInRange,
}));
// The SERP tracking reaches the database through the listing; its join is
// tested on its own (serp-tracking-helpers.test.ts), here it is stubbed.
vi.mock("#server/services/performance/serp-tracking", () => ({
  loadTrackedMarkets: mocks.loadTrackedMarkets,
  serpPositionsOf: mocks.serpPositionsOf,
}));
vi.mock("#server/services/analytics/access", () => ({
  isSourceConfigured: () => true,
  isAnySourceConfigured: () => true,
}));

const TODAY = new Date("2026-11-10T09:30:00Z");
const NO_RANGE = {
  country: "all",
  compare: "previous" as const,
  startDate: null,
  endDate: null,
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.requireOwnedProject.mockResolvedValue({
    id: 1,
    cuid: "p1",
    rootUrl: "https://x.test",
  });
  mocks.loadTrackedMarkets.mockResolvedValue({
    markets: [],
    rankingRows: new Map(),
  });
  mocks.serpPositionsOf.mockResolvedValue({ desktop: null, mobile: null });
  mocks.findByProjectIds.mockResolvedValue([
    { id: 7, lastSyncAt: new Date("2026-11-09T04:00:00Z") },
  ]);
  mocks.latestDateInRange.mockResolvedValue("2026-11-07");
  mocks.strikingDistanceQueries.mockResolvedValue([]);
  mocks.aggregatedQueryPagesByQueries.mockResolvedValue([]);
  mocks.queryDetailTrendRows.mockResolvedValue([]);
  mocks.cuidsByNormalizedQueries.mockResolvedValue(new Map());
  mocks.resolveBrandScope.mockResolvedValue(undefined);
  mocks.findSource.mockResolvedValue(null);
  mocks.landingPathTotalsInRange.mockResolvedValue([]);
});

const CONNECTED = {
  id: 3,
  provider: "google",
  disconnectedAt: null,
  gaConnectionId: 1,
  gaConnection: { reauthRequiredAt: null },
};

const match = (query: string, impressions: number, page: string | null) => ({
  query,
  clicks: 0,
  impressions,
  position: 9,
  previousPosition: null,
  bestPageUrl: page,
  bestPageImpressions: page === null ? null : impressions,
});

describe("getProjectStrikingDistance", () => {
  it("propagates the 404 of the ownership check without touching any data", async () => {
    mocks.requireOwnedProject.mockRejectedValue(
      new ServiceError(404, "Project not found"),
    );

    await expect(
      getProjectStrikingDistance("u1", "p1", NO_RANGE, TODAY),
    ).rejects.toMatchObject({ statusCode: 404 });
    expect(mocks.findByProjectIds).not.toHaveBeenCalled();
    expect(mocks.strikingDistanceQueries).not.toHaveBeenCalled();
  });

  it("answers hasProperty false, and queries nothing, for a project without a property", async () => {
    mocks.findByProjectIds.mockResolvedValue([]);

    const response = await getProjectStrikingDistance(
      "u1",
      "p1",
      NO_RANGE,
      TODAY,
    );

    expect(response).toMatchObject({
      hasProperty: false,
      rows: [],
      window: null,
      totalMatches: 0,
    });
    expect(mocks.latestDateInRange).not.toHaveBeenCalled();
    expect(mocks.strikingDistanceQueries).not.toHaveBeenCalled();
  });

  it("defaults to 28 days anchored on the newest data day, not to the 3 months of the shared filter", async () => {
    await getProjectStrikingDistance("u1", "p1", NO_RANGE, TODAY);

    // The freshness lookup covers the default range ending today.
    expect(mocks.latestDateInRange).toHaveBeenCalledWith(
      [7],
      "2026-10-14",
      "2026-11-10",
    );
    // The aggregation runs over exactly 28 days ending on the newest day with data.
    expect(mocks.strikingDistanceQueries).toHaveBeenCalledWith(
      [7],
      { startDate: "2026-10-11", endDate: "2026-11-07" },
      { startDate: "2026-09-13", endDate: "2026-10-10" },
      "all",
      { minPosition: 5, maxPosition: 20, minImpressions: 10 },
      // No brand filter: no scope reaches the repository.
      undefined,
    );
  });

  it("reports the evaluated window, the equal-length comparison window and the freshness", async () => {
    const response = await getProjectStrikingDistance(
      "u1",
      "p1",
      NO_RANGE,
      TODAY,
    );

    expect(response).toMatchObject({
      hasProperty: true,
      window: { startDate: "2026-10-11", endDate: "2026-11-07" },
      comparisonWindow: { startDate: "2026-09-13", endDate: "2026-10-10" },
      windowClamped: false,
      dataThrough: "2026-11-07",
      lastSyncAt: "2026-11-09T04:00:00.000Z",
    });
  });

  it("keeps an explicit range, bounded to 90 days, and reports the cut", async () => {
    mocks.latestDateInRange.mockResolvedValue("2026-07-10");

    const response = await getProjectStrikingDistance(
      "u1",
      "p1",
      { ...NO_RANGE, startDate: "2020-01-01", endDate: "2026-07-10" },
      TODAY,
    );

    expect(mocks.latestDateInRange).toHaveBeenCalledWith(
      [7],
      "2026-04-11",
      "2026-07-10",
    );
    expect(response.window).toEqual({
      startDate: "2026-04-12",
      endDate: "2026-07-10",
    });
    expect(response.windowClamped).toBe(true);
  });

  it("returns an empty table, with the property known, when the range holds no data", async () => {
    mocks.latestDateInRange.mockResolvedValue(null);

    const response = await getProjectStrikingDistance(
      "u1",
      "p1",
      NO_RANGE,
      TODAY,
    );

    expect(response).toMatchObject({
      hasProperty: true,
      window: null,
      dataThrough: null,
      rows: [],
      lastSyncAt: "2026-11-09T04:00:00.000Z",
    });
    expect(mocks.strikingDistanceQueries).not.toHaveBeenCalled();
  });

  it("reads neither landing pages nor keyword ids when nothing matches", async () => {
    mocks.findSource.mockResolvedValue(CONNECTED);

    await getProjectStrikingDistance("u1", "p1", NO_RANGE, TODAY);

    expect(mocks.landingPathTotalsInRange).not.toHaveBeenCalled();
    expect(mocks.cuidsByNormalizedQueries).not.toHaveBeenCalled();
  });

  it("scores without analytics: no value, weights 70 and 30, no analytics read", async () => {
    mocks.strikingDistanceQueries.mockResolvedValue([
      match("alpha", 400, "https://x.test/a"),
    ]);

    const response = await getProjectStrikingDistance(
      "u1",
      "p1",
      NO_RANGE,
      TODAY,
    );

    expect(mocks.landingPathTotalsInRange).not.toHaveBeenCalled();
    expect(response).toMatchObject({
      weights: { demand: 0.7, value: 0, reach: 0.3 },
      valueBasis: null,
      analytics: { status: "missing", configured: true },
    });
    expect(response.rows[0]).toMatchObject({
      score: 50,
      valueMissingReason: "analytics_not_connected",
    });
  });

  it("reads the landing pages of the window when analytics is connected", async () => {
    mocks.findSource.mockResolvedValue(CONNECTED);
    mocks.strikingDistanceQueries.mockResolvedValue([
      match("alpha", 400, "https://x.test/a"),
    ]);
    mocks.landingPathTotalsInRange.mockResolvedValue([
      {
        host: "x.test",
        landingPath: "/a",
        sessions: 40,
        engagedSessions: 20,
        keyEvents: 4,
      },
    ]);

    const response = await getProjectStrikingDistance(
      "u1",
      "p1",
      NO_RANGE,
      TODAY,
    );

    expect(mocks.landingPathTotalsInRange).toHaveBeenCalledWith(
      3,
      "2026-10-11",
      "2026-11-07",
    );
    expect(response).toMatchObject({
      weights: { demand: 0.5, value: 0.3, reach: 0.2 },
      valueBasis: "key_events",
      analytics: { status: "ok" },
    });
    expect(response.rows[0]?.value).toMatchObject({
      raw: 4,
      basis: "key_events",
    });
  });

  it("scores as without analytics while a connected source has no data for the window", async () => {
    mocks.findSource.mockResolvedValue(CONNECTED);
    mocks.strikingDistanceQueries.mockResolvedValue([
      match("alpha", 400, "https://x.test/a"),
    ]);

    const response = await getProjectStrikingDistance(
      "u1",
      "p1",
      NO_RANGE,
      TODAY,
    );

    expect(response).toMatchObject({
      weights: { demand: 0.7, value: 0, reach: 0.3 },
      valueBasis: null,
      analytics: { status: "ok" },
    });
    expect(response.rows[0]).toMatchObject({
      score: 50,
      valueMissingReason: "no_analytics_data",
    });
  });

  it("keeps the stored values of a connection that needs a new grant", async () => {
    mocks.findSource.mockResolvedValue({
      ...CONNECTED,
      gaConnection: { reauthRequiredAt: new Date() },
    });
    mocks.strikingDistanceQueries.mockResolvedValue([
      match("alpha", 400, "https://x.test/a"),
    ]);

    const response = await getProjectStrikingDistance(
      "u1",
      "p1",
      NO_RANGE,
      TODAY,
    );

    expect(mocks.landingPathTotalsInRange).toHaveBeenCalled();
    expect(response.analytics.status).toBe("reauth");
  });

  it("pages through the first 100 of the chosen order and counts every match", async () => {
    mocks.strikingDistanceQueries.mockResolvedValue(
      Array.from({ length: 130 }, (_, index) =>
        match(`q${String(index).padStart(3, "0")}`, 1000 + index, null),
      ),
    );

    const read = (listing: { offset?: number; limit?: number }) =>
      getProjectStrikingDistance(
        "u1",
        "p1",
        { ...NO_RANGE, sort: "impressions", ...listing },
        TODAY,
      );
    const first = await read({ limit: 50 });
    const last = await read({ offset: 50 });
    const beyond = await read({ offset: 100 });

    expect(first.totalMatches).toBe(130);
    expect(first.rows).toHaveLength(50);
    expect(first.rows[0]?.query).toBe("q129");
    expect(last.rows).toHaveLength(50);
    expect(last.rows[0]?.query).toBe("q079");
    expect(beyond.rows).toEqual([]);
    // Keyword ids are looked up for the returned rows only.
    expect(mocks.cuidsByNormalizedQueries.mock.calls[0]![1]).toHaveLength(50);
  });
});

describe("getStrikingDistanceQueryDetail", () => {
  it("propagates the 404 of the ownership check without reading anything", async () => {
    mocks.requireOwnedProject.mockRejectedValue(
      new ServiceError(404, "Project not found"),
    );

    await expect(
      getStrikingDistanceQueryDetail("u1", "p1", "alpha", NO_RANGE, TODAY),
    ).rejects.toMatchObject({ statusCode: 404 });
    expect(mocks.queryDetailTrendRows).not.toHaveBeenCalled();
    expect(mocks.aggregatedQueryPagesByQueries).not.toHaveBeenCalled();
  });

  it("reads the exact text over the list's window and marks the pages as all countries", async () => {
    mocks.aggregatedQueryPagesByQueries.mockResolvedValue([
      {
        pageUrl: "https://x.test/b",
        impressions: "10",
        clicks: "1",
        position: "7.444",
      },
      {
        pageUrl: "https://x.test/a",
        impressions: "30",
        clicks: "2",
        position: "9",
      },
    ]);

    const detail = await getStrikingDistanceQueryDetail(
      "u1",
      "p1",
      " Alpha/Beta? ",
      { ...NO_RANGE, country: "deu" },
      TODAY,
    );

    expect(mocks.queryDetailTrendRows).toHaveBeenCalledWith(
      [7],
      "2026-10-11",
      "2026-11-07",
      " Alpha/Beta? ",
      "deu",
    );
    expect(detail).toMatchObject({
      country: "deu",
      pageAttributionCountryScope: "all",
      pages: [
        { url: "https://x.test/a", impressions: 30, clicks: 2, position: 9 },
        { url: "https://x.test/b", impressions: 10, clicks: 1, position: 7.44 },
      ],
    });
    expect(detail.positions).toHaveLength(28);
  });

  it("adds the SERP positions of the same window", async () => {
    mocks.serpPositionsOf.mockResolvedValue({
      desktop: [{ date: "2026-11-07", position: 6 }],
      mobile: null,
    });

    const detail = await getStrikingDistanceQueryDetail(
      "u1",
      "p1",
      "alpha",
      NO_RANGE,
      TODAY,
    );

    expect(mocks.serpPositionsOf).toHaveBeenCalledWith(
      { id: 1, domain: "x.test" },
      "alpha",
      { startDate: "2026-10-11", endDate: "2026-11-07" },
      undefined,
    );
    expect(detail.serpPositions).toEqual({
      desktop: [{ date: "2026-11-07", position: 6 }],
      mobile: null,
    });
  });

  it("draws the line of the market the list row shows", async () => {
    const device = (id: string, measured: string) => ({
      id,
      keyword: "Alpha",
      device: "desktop" as const,
      locationCode: 0,
      locationName: null,
      languageCode: "de",
      position: 6,
      previousPosition: 6,
      change: 0,
      pending: false,
      searchVolume: 70,
      rankingUrl: null,
      rankingPage: null,
      fetchFrequency: "high" as const,
      lastMeasuredAt: measured,
      groupId: null,
      groupName: null,
      active: true,
    });
    const market = (locationCode: number, measured: string) => ({
      key: `alpha|${locationCode}|de`,
      normalizedKeyword: "alpha",
      keyword: "Alpha",
      locationCode,
      locationName: null,
      languageCode: "de",
      groupId: null,
      groupName: null,
      desktop: { ...device(`alpha-${locationCode}`, measured), locationCode },
      mobile: null,
    });
    mocks.loadTrackedMarkets.mockResolvedValue({
      markets: [
        market(1004988, "2026-11-06T05:00:00.000Z"),
        market(2276, "2026-11-09T05:00:00.000Z"),
      ],
      rankingRows: new Map(),
    });

    await getStrikingDistanceQueryDetail("u1", "p1", "Alpha", NO_RANGE, TODAY);

    expect(mocks.serpPositionsOf).toHaveBeenCalledWith(
      { id: 1, domain: "x.test" },
      "Alpha",
      { startDate: "2026-10-11", endDate: "2026-11-07" },
      { locationCode: 2276, languageCode: "de" },
    );
  });
});

describe("the SERP of a list row", () => {
  const market = (keyword: string, desktop: number, mobile: number | null) => {
    const device = (position: number | null, kind: "desktop" | "mobile") =>
      position === null
        ? null
        : {
            id: `${keyword}-${kind}`,
            keyword,
            device: kind,
            locationCode: 2276,
            locationName: "Jena",
            languageCode: "de",
            position,
            previousPosition: position + 1,
            change: 1,
            pending: false,
            searchVolume: 880,
            rankingUrl: "https://x.test/a",
            rankingPage: null,
            fetchFrequency: "high" as const,
            lastMeasuredAt: "2026-11-09T05:00:00.000Z",
            groupId: null,
            groupName: null,
            active: true,
          };
    return {
      key: `${keyword}|2276|de`,
      normalizedKeyword: keyword,
      keyword,
      locationCode: 2276,
      locationName: "Jena",
      languageCode: "de",
      groupId: null,
      groupName: null,
      desktop: device(desktop, "desktop"),
      mobile: device(mobile, "mobile"),
    };
  };

  it("matches a query to its tracked keyword with the same normalisation as the keyword queries", async () => {
    mocks.strikingDistanceQueries.mockResolvedValue([
      match("  Alpha   Beta ", 400, "https://x.test/a"),
      match("gamma", 300, "https://x.test/c"),
    ]);
    mocks.loadTrackedMarkets.mockResolvedValue({
      markets: [market("alpha beta", 6, null)],
      rankingRows: new Map(),
    });

    const { rows } = await getProjectStrikingDistance(
      "u1",
      "p1",
      NO_RANGE,
      TODAY,
    );

    const alpha = rows.find((row) => row.query.includes("Alpha"));
    expect(alpha?.serp).toMatchObject({
      desktop: {
        trackedKeywordId: "alpha beta-desktop",
        position: 6,
        change: 1,
      },
      mobile: null,
      searchVolume: 880,
      rankingUrl: "https://x.test/a",
    });
    expect(rows.find((row) => row.query === "gamma")?.serp).toBeNull();
  });
});
