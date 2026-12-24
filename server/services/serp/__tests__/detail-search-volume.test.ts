import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findByProjectAndCuid: vi.fn(),
  findById: vi.fn(),
  findLatestBySerpKeywordId: vi.fn(),
  listBySerpKeywordIdInRange: vi.fn(),
  findVolumeByUnit: vi.fn(),
  findKeywordQueryByProjectAndNormalizedQuery: vi.fn(),
  listByProject: vi.fn(),
  listRulesByGroupIds: vi.fn(),
}));

vi.mock("#server/repositories/account-quota.repo", () => ({
  findSerpDepthByProjectIds: async () => new Map(),
}));
vi.mock("#server/repositories/tracked-keyword.repo", () => ({
  findByProjectAndCuid: mocks.findByProjectAndCuid,
}));
vi.mock("#server/repositories/tracked-keyword-group.repo", () => ({
  listByProject: mocks.listByProject,
  listRulesByGroupIds: mocks.listRulesByGroupIds,
}));
vi.mock("#server/repositories/serp-keyword.repo", () => ({
  findById: mocks.findById,
  findVolumeByUnit: mocks.findVolumeByUnit,
}));
vi.mock("#server/repositories/serp-day-withheld.repo", () => ({
  listDates: vi.fn(async () => []),
}));
vi.mock("#server/repositories/serp-measurement.repo", () => ({
  listByUnitsInRange: vi.fn(async () => []),
}));
vi.mock("#server/repositories/serp-ranking.repo", () => ({
  findLatestBySerpKeywordId: mocks.findLatestBySerpKeywordId,
  listBySerpKeywordIdInRange: mocks.listBySerpKeywordIdInRange,
}));
vi.mock("#server/repositories/keyword-target-page.repo", () => ({
  findKeywordQueryByProjectAndNormalizedQuery:
    mocks.findKeywordQueryByProjectAndNormalizedQuery,
}));
vi.mock("#server/repositories/gsc-property.repo", () => ({
  findByProjectIds: vi.fn().mockResolvedValue([]),
}));
vi.mock("#server/repositories/gsc-daily-query.repo", () => ({
  queryDetailTrendRows: vi.fn().mockResolvedValue([]),
}));

const { getTrackedKeywordDetail } = await import("../detail");

const FILTERS = {
  startDate: "2026-06-01",
  endDate: "2026-06-30",
  compare: "previous" as const,
};

const ranking = (
  date: string,
  features: string[],
  featureItems: unknown[],
) => ({
  date,
  items: [],
  features,
  featureItems,
  fetchedAt: new Date(`${date}T06:00:00.000Z`),
});

describe("getTrackedKeywordDetail — keyword data and AI overview", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.findByProjectAndCuid.mockResolvedValue({
      id: 1,
      cuid: "tk_1",
      serpKeywordId: 7,
      fetchFrequency: "daily",
      groupId: null,
      normalizedKeyword: "seo tool",
    });
    mocks.findById.mockResolvedValue({
      id: 7,
      normalizedKeyword: "seo tool",
      locationCode: 2276,
      languageCode: "de",
      device: "desktop" as const,
      keyword: "seo tool",
    });
    mocks.findLatestBySerpKeywordId.mockResolvedValue(undefined);
    mocks.listBySerpKeywordIdInRange.mockResolvedValue([]);
    mocks.findKeywordQueryByProjectAndNormalizedQuery.mockResolvedValue(null);
    mocks.listByProject.mockResolvedValue([]);
    mocks.listRulesByGroupIds.mockResolvedValue([]);
  });

  it("exposes cpc, competition and the latest 12 months", async () => {
    const monthlySearches = [];
    for (let m = 1; m <= 12; m++) {
      monthlySearches.push({ year: 2025, month: m, searchVolume: m });
    }
    monthlySearches.push({ year: 2026, month: 1, searchVolume: null });
    mocks.findVolumeByUnit.mockResolvedValue({
      searchVolume: 900,
      cpc: 1.25,
      competition: "MEDIUM",
      monthlySearches,
    });

    const detail = await getTrackedKeywordDetail(1, "acme.de", "tk_1", FILTERS);

    expect(detail?.searchVolume).toBe(900);
    expect(detail?.cpc).toBe(1.25);
    expect(detail?.competition).toBe("MEDIUM");
    expect(detail?.monthlySearches).toHaveLength(12);
    expect(detail?.monthlySearches[0]).toEqual({
      year: 2025,
      month: 2,
      searchVolume: 2,
    });
    expect(detail?.monthlySearches[11]).toEqual({
      year: 2026,
      month: 1,
      searchVolume: null,
    });
  });

  it("is null / empty without volume data or with an unknown label", async () => {
    mocks.findVolumeByUnit.mockResolvedValue(undefined);
    let detail = await getTrackedKeywordDetail(1, "acme.de", "tk_1", FILTERS);
    expect(detail).toMatchObject({
      searchVolume: null,
      cpc: null,
      competition: null,
      monthlySearches: [],
    });

    mocks.findVolumeByUnit.mockResolvedValue({
      searchVolume: 10,
      cpc: null,
      competition: "UNSPECIFIED",
      monthlySearches: null,
    });
    detail = await getTrackedKeywordDetail(1, "acme.de", "tk_1", FILTERS);
    expect(detail).toMatchObject({ cpc: null, competition: null });
    expect(detail?.monthlySearches).toEqual([]);
  });

  it("counts AI overview days over the selected window", async () => {
    mocks.findVolumeByUnit.mockResolvedValue(undefined);
    const own = {
      type: "ai_overview",
      rank: 1,
      domain: "www.acme.de",
      url: null,
      title: null,
      blockRankAbsolute: 1,
      rating: null,
      phone: null,
      cid: null,
    };
    mocks.listBySerpKeywordIdInRange.mockResolvedValue([
      ranking("2026-06-01", [], []),
      ranking("2026-06-02", ["ai_overview"], []),
      ranking("2026-06-03", ["ai_overview"], [own]),
    ]);

    const detail = await getTrackedKeywordDetail(1, "acme.de", "tk_1", FILTERS);

    expect(detail?.aiOverview).toEqual({
      measuredDays: 3,
      onPageDays: 2,
      ownDays: 1,
      sourceDays: { "acme.de": 1 },
    });
  });
});
