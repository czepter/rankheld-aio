import { beforeEach, describe, expect, it, vi } from "vitest";

import { ServiceError } from "#server/services/errors";
import { getProjectStrikingDistance } from "#server/services/performance/striking-distance";

const mocks = vi.hoisted(() => ({
  requireOwnedProject: vi.fn(),
  findByProjectIds: vi.fn(),
  latestDateInRange: vi.fn(),
  strikingDistanceQueries: vi.fn(),
  weightedPositionsForQueries: vi.fn(),
  aggregatedQueryPagesByQueries: vi.fn(),
  listByProjectId: vi.fn(),
  resolveBrandScope: vi.fn(),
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
  weightedPositionsForQueries: mocks.weightedPositionsForQueries,
}));
vi.mock("#server/repositories/gsc-daily-query.repo", () => ({
  aggregatedQueryPagesByQueries: mocks.aggregatedQueryPagesByQueries,
}));
vi.mock("#server/repositories/keyword-query.repo", () => ({
  listByProjectId: mocks.listByProjectId,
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
  mocks.requireOwnedProject.mockResolvedValue({ id: 1, cuid: "p1" });
  mocks.findByProjectIds.mockResolvedValue([
    { id: 7, lastSyncAt: new Date("2026-11-09T04:00:00Z") },
  ]);
  mocks.latestDateInRange.mockResolvedValue("2026-11-07");
  mocks.strikingDistanceQueries.mockResolvedValue([]);
  mocks.weightedPositionsForQueries.mockResolvedValue([]);
  mocks.aggregatedQueryPagesByQueries.mockResolvedValue([]);
  mocks.listByProjectId.mockResolvedValue([]);
  mocks.resolveBrandScope.mockResolvedValue(undefined);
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
      "2026-10-11",
      "2026-11-07",
      "all",
      { minPosition: 5, maxPosition: 20, minImpressions: 10, limit: 100 },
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

  it("skips the follow-up lookups when nothing matches", async () => {
    await getProjectStrikingDistance("u1", "p1", NO_RANGE, TODAY);

    expect(mocks.weightedPositionsForQueries).not.toHaveBeenCalled();
    expect(mocks.aggregatedQueryPagesByQueries).not.toHaveBeenCalled();
    expect(mocks.listByProjectId).not.toHaveBeenCalled();
  });

  it("shapes the matches with trend, best page and keyword id, and reports the total", async () => {
    mocks.strikingDistanceQueries.mockResolvedValue([
      {
        query: "Alpha Beta",
        clicks: "12",
        impressions: "400",
        position: "9.5",
        totalMatches: 130,
      },
      {
        query: "gamma",
        clicks: 0,
        impressions: 50,
        position: 14,
        totalMatches: 130,
      },
    ]);
    mocks.weightedPositionsForQueries.mockResolvedValue([
      { query: "Alpha Beta", position: 12.5 },
    ]);
    mocks.aggregatedQueryPagesByQueries.mockResolvedValue([
      {
        query: "Alpha Beta",
        pageUrl: "https://x.test/a",
        impressions: "300",
        clicks: "10",
      },
      {
        query: "Alpha Beta",
        pageUrl: "https://x.test/b",
        impressions: "100",
        clicks: "2",
      },
    ]);
    mocks.listByProjectId.mockResolvedValue([
      { normalizedQuery: "alpha beta", cuid: "kq_1" },
    ]);

    const response = await getProjectStrikingDistance(
      "u1",
      "p1",
      NO_RANGE,
      TODAY,
    );

    expect(response.totalMatches).toBe(130);
    expect(response.rows).toEqual([
      {
        id: "kq_1",
        query: "Alpha Beta",
        impressions: 400,
        clicks: 12,
        ctr: 3,
        position: 9.5,
        bestPage: { url: "https://x.test/a", impressions: 300 },
        change: 3,
      },
      {
        id: null,
        query: "gamma",
        impressions: 50,
        clicks: 0,
        ctr: 0,
        position: 14,
        bestPage: null,
        change: null,
      },
    ]);
    // Follow-ups are limited to the matched query texts and use the right windows.
    expect(mocks.weightedPositionsForQueries).toHaveBeenCalledWith(
      [7],
      "2026-09-13",
      "2026-10-10",
      "all",
      ["Alpha Beta", "gamma"],
    );
    expect(mocks.aggregatedQueryPagesByQueries).toHaveBeenCalledWith(
      [7],
      "2026-10-11",
      "2026-11-07",
      ["Alpha Beta", "gamma"],
    );
  });
});
