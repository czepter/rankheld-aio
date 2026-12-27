import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  LatestWithFeatureItemsRow,
  RangeRow,
  RangeWithFeatureItemsRow,
  WithOwn,
} from "#server/repositories/serp-own-position.repo";
import type { HistoryRankingRow } from "#server/repositories/serp-ranking.repo";
import { ownRankForDomain } from "#server/workers/lib/serp/dataforseo";
import { isPositionKnown } from "~~/shared/utils/serp-coverage";
import { summarizeAiOverview } from "../ai-overview";
import { compareSitesDay, summarizeCompareSites } from "../compare-sites";
import { coverageOf } from "../coverage";
import {
  aggregateRankHistory,
  buildRankHistoryPoints,
  latestMonthlySearches,
  monthlySearchesByMonth,
  normalizeCompetition,
  toFeatures,
  toItems,
} from "../ranking-shapes";

const PROJECT_ID = 42;
const KEYWORD_CUID = "tk_detail_history_1";
const UNIT_ID = 501;

const mocks = vi.hoisted(() => ({
  trackedKeywordFindByProjectAndCuid: vi.fn(),
  serpKeywordFindById: vi.fn(),
  serpKeywordFindVolumeByUnit: vi.fn(),
  serpOwnPositionFindLatestWithFeatureItems: vi.fn(),
  serpOwnPositionListRangeWithFeatureItems: vi.fn(),
  serpOwnPositionListRange: vi.fn(),
  serpRankingFindLatestBySerpKeywordId: vi.fn(),
  serpRankingListBySerpKeywordIdInRange: vi.fn(),
  serpRankingListHistoryBySerpKeywordIdInRange: vi.fn(),
  serpRankingListItemsByUnitDates: vi.fn(),
  serpDayWithheldListDates: vi.fn(),
  serpMeasurementListByUnitsInRange: vi.fn(),
  serpDepthOfProject: vi.fn(),
  trackedKeywordGroupListByProject: vi.fn(),
  trackedKeywordGroupListRulesByGroupIds: vi.fn(),
  trackedCompetitorListByProject: vi.fn(),
  keywordTargetPageFindKeywordQuery: vi.fn(),
  gscPropertyFindByProjectIds: vi.fn(),
  gscDailyQueryDetailTrendRows: vi.fn(),
}));

vi.mock("#server/db", () => ({ db: {} }));

vi.mock("#server/repositories/tracked-keyword.repo", () => ({
  findByProjectAndCuid: mocks.trackedKeywordFindByProjectAndCuid,
}));

vi.mock("#server/repositories/serp-keyword.repo", () => ({
  findById: mocks.serpKeywordFindById,
  findVolumeByUnit: mocks.serpKeywordFindVolumeByUnit,
}));

vi.mock("#server/repositories/serp-own-position.repo", () => ({
  findLatestWithFeatureItems: mocks.serpOwnPositionFindLatestWithFeatureItems,
  listRangeWithFeatureItems: mocks.serpOwnPositionListRangeWithFeatureItems,
  listRange: mocks.serpOwnPositionListRange,
}));

vi.mock("#server/repositories/serp-ranking.repo", () => ({
  findLatestBySerpKeywordId: mocks.serpRankingFindLatestBySerpKeywordId,
  listBySerpKeywordIdInRange: mocks.serpRankingListBySerpKeywordIdInRange,
  listHistoryBySerpKeywordIdInRange:
    mocks.serpRankingListHistoryBySerpKeywordIdInRange,
  listItemsByUnitDates: mocks.serpRankingListItemsByUnitDates,
}));

vi.mock("#server/repositories/serp-day-withheld.repo", () => ({
  listDates: mocks.serpDayWithheldListDates,
}));

vi.mock("#server/repositories/serp-measurement.repo", () => ({
  listByUnitsInRange: mocks.serpMeasurementListByUnitsInRange,
}));

vi.mock("#server/services/serp/depth", () => ({
  serpDepthOfProject: mocks.serpDepthOfProject,
}));

vi.mock("#server/repositories/tracked-keyword-group.repo", () => ({
  listByProject: mocks.trackedKeywordGroupListByProject,
  listRulesByGroupIds: mocks.trackedKeywordGroupListRulesByGroupIds,
}));

vi.mock("#server/repositories/tracked-competitor.repo", () => ({
  listByProject: mocks.trackedCompetitorListByProject,
}));

vi.mock("#server/repositories/keyword-target-page.repo", () => ({
  findKeywordQueryByProjectAndNormalizedQuery:
    mocks.keywordTargetPageFindKeywordQuery,
}));

vi.mock("#server/repositories/gsc-property.repo", () => ({
  findByProjectIds: mocks.gscPropertyFindByProjectIds,
}));

vi.mock("#server/repositories/gsc-daily-query.repo", () => ({
  queryDetailTrendRows: mocks.gscDailyQueryDetailTrendRows,
}));

const { getTrackedKeywordDetail } = await import("../detail");
const { getTrackedKeywordHistory, getTrackedKeywordHistoryResponse } =
  await import("../history");

const makeTracked = () => ({
  id: 99,
  cuid: KEYWORD_CUID,
  projectId: PROJECT_ID,
  serpKeywordId: UNIT_ID,
  keyword: "SEO Beratung München",
  normalizedKeyword: "seo beratung münchen",
  targetPageId: null,
  targetPageUrl: "https://example.de/seo-beratung",
  groupId: 10,
  active: true,
  fetchFrequency: "high",
  activatedAt: new Date("2026-01-01T00:00:00.000Z"),
  alertEvaluatedThrough: null,
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
  updatedAt: new Date("2026-01-01T00:00:00.000Z"),
});

const makeUnit = () => ({
  id: UNIT_ID,
  keyword: "SEO Beratung München",
  normalizedKeyword: "seo beratung münchen",
  device: "desktop",
  locationCode: 2276,
  languageCode: "de",
});

const makeVolume = () => ({
  searchVolume: 1900,
  cpc: 4.25,
  lowTopOfPageBid: 1.8,
  highTopOfPageBid: 6.4,
  competitionIndex: 72,
  competition: "MEDIUM",
  monthlySearches: [
    { year: 2026, month: 11, searchVolume: 1600 },
    { year: 2026, month: 12, searchVolume: 2100 },
  ],
});

/**
 * Deterministic wave tracker: each mocked DB call starts on the current wave,
 * yields for a short macrotask tick so all calls fired within the same
 * Promise.all share the exact same wave number, and bumps the wave once all
 * concurrent calls in that wave finish.
 */
function createWaveTracker() {
  let wave = 0;
  let inFlight = 0;
  let maxConcurrentInWave = 0;
  const events: { wave: number; name: string }[] = [];

  const track = <Args extends unknown[], Result>(
    name: string,
    impl: (...args: Args) => Result | Promise<Result>,
  ) => {
    return async (...args: Args): Promise<Result> => {
      if (inFlight === 0) {
        wave += 1;
      }
      const myWave = wave;
      inFlight += 1;
      maxConcurrentInWave = Math.max(maxConcurrentInWave, inFlight);
      events.push({ wave: myWave, name });
      await new Promise((resolve) => setTimeout(resolve, 15));
      try {
        return await impl(...args);
      } finally {
        inFlight -= 1;
      }
    };
  };

  return {
    track,
    get totalWaves() {
      return wave;
    },
    get maxConcurrent() {
      return maxConcurrentInWave;
    },
    waveOf(name: string) {
      return events.filter((e) => e.name === name).map((e) => e.wave);
    },
    namesInWave(w: number) {
      return events.filter((e) => e.wave === w).map((e) => e.name);
    },
  };
}

describe("detail.ts trim and wave collapse", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.trackedKeywordFindByProjectAndCuid.mockResolvedValue(makeTracked());
    mocks.serpKeywordFindById.mockResolvedValue(makeUnit());
    mocks.serpKeywordFindVolumeByUnit.mockResolvedValue(makeVolume());
    mocks.trackedKeywordGroupListByProject.mockResolvedValue([
      {
        id: 10,
        cuid: "grp_core",
        projectId: PROJECT_ID,
        name: "Core SEO",
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
      },
    ]);
    mocks.trackedKeywordGroupListRulesByGroupIds.mockResolvedValue([]);
    mocks.serpDayWithheldListDates.mockResolvedValue(["2026-12-24"]);
    mocks.serpDepthOfProject.mockResolvedValue(50);
    mocks.keywordTargetPageFindKeywordQuery.mockResolvedValue({
      query: "seo beratung münchen",
    });
    mocks.gscPropertyFindByProjectIds.mockResolvedValue([
      { id: 701 },
      { id: 702 },
    ]);
    mocks.serpRankingListItemsByUnitDates.mockResolvedValue([]);
  });

  it("preserves exact DTO parity (compareSites, aiOverview, deltas, spendLimitedDays, GSC overlay), uses ownPositionDomain, and makes 0 calls to serpRankingRepo.listBySerpKeywordIdInRange", async () => {
    const rawDomain = "www.Example.DE";
    const expectedPositionDomain = "example.de";
    const filters = {
      startDate: "2026-12-21",
      endDate: "2026-12-27",
      compare: "previous" as const,
    };
    const now = new Date("2026-12-27T12:00:00.000Z");

    const aiFeatureItems = [
      {
        type: "ai_overview",
        rank: 1,
        domain: "example.de",
        url: "https://example.de/seo-beratung",
        title: "SEO Beratung",
        blockRankAbsolute: 1,
        rating: null,
        phone: null,
        cid: null,
      },
      {
        type: "ai_overview",
        rank: 2,
        domain: "partner.de",
        url: "https://partner.de/ratgeber",
        title: "Ratgeber",
        blockRankAbsolute: 1,
        rating: null,
        phone: null,
        cid: null,
      },
    ];
    const compareFeatureItems = [
      {
        type: "compare_sites",
        rank: 2,
        domain: "example.de",
        url: "https://example.de/seo-beratung",
        title: "Example SEO",
        blockRankAbsolute: 4,
        rating: null,
        phone: null,
        cid: null,
      },
    ];

    // Full legacy ranking rows (used to compute the exact baseline expectation)
    const legacyWindowRows = [
      {
        serpKeywordId: UNIT_ID,
        date: "2026-12-22",
        items: [
          {
            rank: 6,
            domain: "example.de",
            url: "https://example.de/seo-beratung",
            title: "Example",
          },
        ],
        features: ["ai_overview"],
        featureItems: aiFeatureItems,
        resultCount: 50,
        seResultsCount: 50000,
      },
      // Partial day without own domain -> unknown, must be excluded from best/worst/avg
      {
        serpKeywordId: UNIT_ID,
        date: "2026-12-25",
        items: [
          {
            rank: 1,
            domain: "other.de",
            url: "https://other.de/",
            title: "Other",
          },
        ],
        features: [],
        featureItems: [],
        resultCount: 20,
        seResultsCount: 50000,
      },
      {
        serpKeywordId: UNIT_ID,
        date: "2026-12-27",
        items: [
          {
            rank: 3,
            domain: "example.de",
            url: "https://example.de/seo-beratung",
            title: "Example",
          },
        ],
        features: ["compare_sites", "ai_overview"],
        featureItems: [...compareFeatureItems, ...aiFeatureItems],
        resultCount: 50,
        seResultsCount: 50000,
      },
    ];
    const legacyComparisonRows = [
      {
        serpKeywordId: UNIT_ID,
        date: "2026-12-15",
        items: [
          {
            rank: 8,
            domain: "example.de",
            url: "https://example.de/seo-beratung",
            title: "Example",
          },
        ],
        features: [],
        featureItems: [],
        resultCount: 50,
        seResultsCount: 50000,
      },
      {
        serpKeywordId: UNIT_ID,
        date: "2026-12-19",
        items: [
          {
            rank: 10,
            domain: "example.de",
            url: "https://example.de/seo-beratung",
            title: "Example",
          },
        ],
        features: [],
        featureItems: [],
        resultCount: 50,
        seResultsCount: 50000,
      },
    ];
    const latestFetchedAt = new Date("2026-12-27T05:30:00.000Z");
    const legacyLatest = {
      ...legacyWindowRows[2]!,
      fetchedAt: latestFetchedAt,
    };

    // Slim own-position rows returned by serpOwnPositionRepo (no items!)
    const slimWindowRows: WithOwn<RangeWithFeatureItemsRow>[] = [
      {
        serpKeywordId: UNIT_ID,
        date: "2026-12-22",
        features: ["ai_overview"],
        featureItems: aiFeatureItems,
        resultCount: 50,
        seResultsCount: 50000,
        own: {
          rank: 6,
          url: "https://example.de/seo-beratung",
          title: "Example",
          duplicateUrls: [],
        },
      },
      {
        serpKeywordId: UNIT_ID,
        date: "2026-12-25",
        features: [],
        featureItems: [],
        resultCount: 20,
        seResultsCount: 50000,
        own: { rank: null, url: null, title: null, duplicateUrls: [] },
      },
      {
        serpKeywordId: UNIT_ID,
        date: "2026-12-27",
        features: ["compare_sites", "ai_overview"],
        featureItems: [...compareFeatureItems, ...aiFeatureItems],
        resultCount: 50,
        seResultsCount: 50000,
        own: {
          rank: 3,
          url: "https://example.de/seo-beratung",
          title: "Example",
          duplicateUrls: [],
        },
      },
    ];
    const slimComparisonRows: WithOwn<RangeRow>[] = [
      {
        serpKeywordId: UNIT_ID,
        date: "2026-12-15",
        resultCount: 50,
        seResultsCount: 50000,
        own: {
          rank: 8,
          url: "https://example.de/seo-beratung",
          title: "Example",
          duplicateUrls: [],
        },
      },
      {
        serpKeywordId: UNIT_ID,
        date: "2026-12-19",
        resultCount: 50,
        seResultsCount: 50000,
        own: {
          rank: 10,
          url: "https://example.de/seo-beratung",
          title: "Example",
          duplicateUrls: [],
        },
      },
    ];
    const slimLatest: WithOwn<LatestWithFeatureItemsRow> = {
      serpKeywordId: UNIT_ID,
      date: "2026-12-27",
      features: ["compare_sites", "ai_overview"],
      featureItems: [...compareFeatureItems, ...aiFeatureItems],
      fetchedAt: latestFetchedAt,
      resultCount: 50,
      seResultsCount: 50000,
      own: {
        rank: 3,
        url: "https://example.de/seo-beratung",
        title: "Example",
        duplicateUrls: [],
      },
    };

    const measurements = [
      {
        serpKeywordId: UNIT_ID,
        date: "2026-12-15",
        status: "ok",
        depthRequested: 50,
        depthFetched: 50,
        failedPages: [],
      },
      {
        serpKeywordId: UNIT_ID,
        date: "2026-12-19",
        status: "ok",
        depthRequested: 50,
        depthFetched: 50,
        failedPages: [],
      },
      {
        serpKeywordId: UNIT_ID,
        date: "2026-12-22",
        status: "ok",
        depthRequested: 50,
        depthFetched: 50,
        failedPages: [],
      },
      {
        serpKeywordId: UNIT_ID,
        date: "2026-12-25",
        status: "partial",
        depthRequested: 50,
        depthFetched: 20,
        failedPages: [3, 4, 5],
      },
      {
        serpKeywordId: UNIT_ID,
        date: "2026-12-27",
        status: "ok",
        depthRequested: 50,
        depthFetched: 50,
        failedPages: [],
      },
    ];

    mocks.serpOwnPositionFindLatestWithFeatureItems.mockResolvedValue(
      slimLatest,
    );
    mocks.serpOwnPositionListRangeWithFeatureItems.mockResolvedValue(
      slimWindowRows,
    );
    mocks.serpOwnPositionListRange.mockResolvedValue(slimComparisonRows);
    mocks.serpMeasurementListByUnitsInRange.mockResolvedValue(measurements);
    mocks.gscDailyQueryDetailTrendRows.mockImplementation(
      async (_props: number[], start: string) =>
        start === "2026-11-29"
          ? [
              {
                date: "2026-12-20",
                clicks: 30,
                impressions: 300,
                position: 4.5,
              },
              {
                date: "2026-12-26",
                clicks: 30,
                impressions: 100,
                position: 2.5,
              },
            ]
          : [
              {
                date: "2026-11-10",
                clicks: 40,
                impressions: 400,
                position: 6.0,
              },
            ],
    );

    const detail = await getTrackedKeywordDetail(
      PROJECT_ID,
      rawDomain,
      KEYWORD_CUID,
      filters,
      now,
    );

    // Compute reference DTO using the legacy full-items codepath
    const cov = coverageOf(measurements, 50);
    const toLegacyHistory = (rows: typeof legacyWindowRows) =>
      rows.flatMap((row) => {
        const rank = ownRankForDomain(toItems(row.items), rawDomain);
        return isPositionKnown(rank, cov(row))
          ? [{ date: row.date, rank }]
          : [];
      });
    const agg = aggregateRankHistory(toLegacyHistory(legacyWindowRows));
    const compAgg = aggregateRankHistory(toLegacyHistory(legacyComparisonRows));
    const vol = makeVolume();

    expect(detail).toEqual({
      id: KEYWORD_CUID,
      keyword: "SEO Beratung München",
      spendLimitedDays: ["2026-12-24"],
      device: "desktop",
      locationCode: 2276,
      languageCode: "de",
      targetPageUrl: "https://example.de/seo-beratung",
      active: true,
      groupId: "grp_core",
      groupName: "Core SEO",
      groupIsManual: true,
      fetchFrequency: "high",
      position: 3,
      positionUnknown: false,
      checkedDepth: 50,
      bestPosition: agg.bestPosition,
      bestPositionDate: agg.bestPositionDate,
      worstPosition: agg.worstPosition,
      worstPositionDate: agg.worstPositionDate,
      avgPosition: agg.avgPosition,
      avgPositionDelta:
        Math.round((agg.avgPosition! - compAgg.avgPosition!) * 10) / 10,
      measuredDays: agg.measuredDays,
      foundDays: agg.foundDays,
      change: agg.change,
      features: toFeatures(legacyLatest.features),
      searchVolume: vol.searchVolume,
      cpc: vol.cpc,
      lowTopOfPageBid: vol.lowTopOfPageBid,
      highTopOfPageBid: vol.highTopOfPageBid,
      competitionIndex: vol.competitionIndex,
      competition: normalizeCompetition(vol.competition),
      monthlySearches: latestMonthlySearches(vol.monthlySearches),
      gscAvgPosition: 4,
      gscClicks: 60,
      gscClicksChangePercent: 50,
      lastMeasuredAt: latestFetchedAt.toISOString(),
      pending: false,
      compareSites: summarizeCompareSites(
        legacyWindowRows,
        legacyLatest,
        rawDomain,
      ),
      aiOverview: summarizeAiOverview(legacyWindowRows, rawDomain),
    });

    // Zero full-row serpRankingRepo reads!
    expect(mocks.serpRankingListBySerpKeywordIdInRange).not.toHaveBeenCalled();
    expect(mocks.serpRankingFindLatestBySerpKeywordId).not.toHaveBeenCalled();
    expect(mocks.serpRankingListItemsByUnitDates).not.toHaveBeenCalled();

    // Normalized ownPositionDomain AND projectId (visibleToProject) passed to all 3 repo calls
    expect(
      mocks.serpOwnPositionFindLatestWithFeatureItems,
    ).toHaveBeenCalledWith(UNIT_ID, expectedPositionDomain, PROJECT_ID);
    expect(mocks.serpOwnPositionListRangeWithFeatureItems).toHaveBeenCalledWith(
      [UNIT_ID],
      expectedPositionDomain,
      "2026-12-21",
      "2026-12-27",
      PROJECT_ID,
    );
    expect(mocks.serpOwnPositionListRange).toHaveBeenCalledWith(
      [UNIT_ID],
      expectedPositionDomain,
      "2026-12-14",
      "2026-12-20",
      PROJECT_ID,
    );

    // Both GSC queries scoped strictly to this project's propertyIds
    expect(mocks.gscDailyQueryDetailTrendRows).toHaveBeenCalledTimes(2);
    for (const call of mocks.gscDailyQueryDetailTrendRows.mock.calls) {
      expect(call[0]).toEqual([701, 702]);
    }
  });

  it("falls back through completeOwnPositions with visibleToProject and punycode ownPositionDomain when own is null (respecting depth cut)", async () => {
    const idnDomain = "www.münchen.de";
    const expectedPunycode = "xn--mnchen-3ya.de";

    // Stored own row missing (own: null); fallback listItemsByUnitDates returns
    // items already cut to viewer depth 30 (rank 40 stripped -> not found).
    mocks.serpDepthOfProject.mockResolvedValue(30);
    mocks.serpOwnPositionFindLatestWithFeatureItems.mockResolvedValue({
      serpKeywordId: UNIT_ID,
      date: "2026-12-27",
      features: [],
      featureItems: [],
      fetchedAt: new Date("2026-12-27T04:00:00.000Z"),
      resultCount: 30,
      seResultsCount: 5000,
      own: null,
    });
    mocks.serpOwnPositionListRangeWithFeatureItems.mockResolvedValue([
      {
        serpKeywordId: UNIT_ID,
        date: "2026-12-27",
        features: [],
        featureItems: [],
        resultCount: 30,
        seResultsCount: 5000,
        own: null,
      },
    ]);
    mocks.serpOwnPositionListRange.mockResolvedValue([]);
    mocks.serpRankingListItemsByUnitDates.mockResolvedValue([
      {
        serpKeywordId: UNIT_ID,
        date: "2026-12-27",
        // Viewer depth 30 cut away rank 40 of xn--mnchen-3ya.de
        items: [
          {
            rank: 1,
            domain: "other.de",
            url: "https://other.de/",
            title: "Other",
          },
        ],
        seResultsCount: 5000,
      },
    ]);
    mocks.serpMeasurementListByUnitsInRange.mockResolvedValue([
      {
        serpKeywordId: UNIT_ID,
        date: "2026-12-27",
        status: "ok",
        depthRequested: 30,
        depthFetched: 30,
        failedPages: [],
      },
    ]);
    mocks.keywordTargetPageFindKeywordQuery.mockResolvedValue(null);

    const detail = await getTrackedKeywordDetail(
      PROJECT_ID,
      idnDomain,
      KEYWORD_CUID,
      { startDate: "2026-12-21", endDate: "2026-12-27", compare: "previous" },
    );

    expect(detail?.position).toBeNull();
    expect(detail?.bestPosition).toBeNull();
    expect(detail?.checkedDepth).toBe(30);
    expect(
      mocks.serpOwnPositionFindLatestWithFeatureItems,
    ).toHaveBeenCalledWith(UNIT_ID, expectedPunycode, PROJECT_ID);
    expect(mocks.serpOwnPositionListRangeWithFeatureItems).toHaveBeenCalledWith(
      [UNIT_ID],
      expectedPunycode,
      "2026-12-21",
      "2026-12-27",
      PROJECT_ID,
    );
    // completeOwnPositions passed PROJECT_ID as visibleToProject so cutToViewer ran
    expect(mocks.serpRankingListItemsByUnitDates).toHaveBeenCalledWith(
      [{ serpKeywordId: UNIT_ID, date: "2026-12-27" }],
      PROJECT_ID,
    );
  });

  it("collapses 9 serial DB waves down to 4 waves with parallel Wave 2, Wave 3, and Wave 4", async () => {
    const tracker = createWaveTracker();

    mocks.trackedKeywordFindByProjectAndCuid.mockImplementation(
      tracker.track("tracked", () => makeTracked()),
    );
    mocks.serpKeywordFindById.mockImplementation(
      tracker.track("unit", () => makeUnit()),
    );
    mocks.gscPropertyFindByProjectIds.mockImplementation(
      tracker.track("gscProperties", () => [{ id: 701 }]),
    );
    mocks.serpDayWithheldListDates.mockImplementation(
      tracker.track("spendLimitedDays", () => []),
    );
    mocks.serpOwnPositionFindLatestWithFeatureItems.mockImplementation(
      tracker.track("latest", () => ({
        serpKeywordId: UNIT_ID,
        date: "2026-12-27",
        features: [],
        featureItems: [],
        fetchedAt: new Date("2026-12-27T04:00:00.000Z"),
        resultCount: 50,
        seResultsCount: 5000,
        own: {
          rank: 4,
          url: "https://example.de/",
          title: "Ex",
          duplicateUrls: [],
        },
      })),
    );
    mocks.serpOwnPositionListRangeWithFeatureItems.mockImplementation(
      tracker.track("windowRows", () => [
        {
          serpKeywordId: UNIT_ID,
          date: "2026-12-27",
          features: [],
          featureItems: [],
          resultCount: 50,
          seResultsCount: 5000,
          own: {
            rank: 4,
            url: "https://example.de/",
            title: "Ex",
            duplicateUrls: [],
          },
        },
      ]),
    );
    mocks.serpOwnPositionListRange.mockImplementation(
      tracker.track("comparisonRows", () => []),
    );
    mocks.trackedKeywordGroupListByProject.mockImplementation(
      tracker.track("groups", () => []),
    );
    mocks.serpKeywordFindVolumeByUnit.mockImplementation(
      tracker.track("volume", () => makeVolume()),
    );
    mocks.keywordTargetPageFindKeywordQuery.mockImplementation(
      tracker.track("keywordQuery", () => ({ query: "seo beratung münchen" })),
    );
    mocks.serpMeasurementListByUnitsInRange.mockImplementation(
      tracker.track("measurements", () => []),
    );
    mocks.serpDepthOfProject.mockImplementation(
      tracker.track("depth", () => 50),
    );
    mocks.gscDailyQueryDetailTrendRows.mockImplementation(
      tracker.track("gscTrend", () => [
        { date: "2026-12-20", clicks: 10, impressions: 100, position: 3.0 },
      ]),
    );

    const detail = await getTrackedKeywordDetail(
      PROJECT_ID,
      "example.de",
      KEYWORD_CUID,
      { startDate: "2026-12-21", endDate: "2026-12-27", compare: "previous" },
      new Date("2026-12-27T12:00:00.000Z"),
    );

    expect(detail).not.toBeNull();
    // Collapsed from 9 serial waves to exactly 4 waves!
    expect(tracker.totalWaves).toBe(4);
    expect(tracker.namesInWave(1)).toEqual(["tracked"]);
    expect(new Set(tracker.namesInWave(2))).toEqual(
      new Set(["unit", "gscProperties", "spendLimitedDays"]),
    );
    expect(new Set(tracker.namesInWave(3))).toEqual(
      new Set([
        "latest",
        "windowRows",
        "comparisonRows",
        "groups",
        "volume",
        "keywordQuery",
      ]),
    );
    expect(tracker.namesInWave(4).sort()).toEqual([
      "depth",
      "gscTrend",
      "gscTrend",
      "measurements",
    ]);
  });
});

describe("history.ts trim and wave collapse", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.trackedKeywordFindByProjectAndCuid.mockResolvedValue(makeTracked());
    mocks.serpKeywordFindById.mockResolvedValue(makeUnit());
    mocks.serpKeywordFindVolumeByUnit.mockResolvedValue(makeVolume());
    mocks.trackedCompetitorListByProject.mockResolvedValue([]);
    mocks.serpDayWithheldListDates.mockResolvedValue(["2026-12-24"]);
    mocks.serpDepthOfProject.mockResolvedValue(50);
    mocks.keywordTargetPageFindKeywordQuery.mockResolvedValue({
      query: "seo beratung münchen",
    });
    mocks.gscPropertyFindByProjectIds.mockResolvedValue([{ id: 701 }]);
  });

  it("preserves exact DTO parity and STILL computes serpMovement when trackedCompetitors is empty, while calling findByProjectAndCuid only ONCE in getTrackedKeywordHistoryResponse", async () => {
    const domain = "example.de";
    const compareItems = [
      {
        type: "compare_sites",
        rank: 1,
        domain: "example.de",
        url: "https://example.de/seo-beratung",
        title: "Example",
        blockRankAbsolute: 3,
        rating: null,
        phone: null,
        cid: null,
      },
    ];
    const rankingRows: HistoryRankingRow[] = [
      {
        serpKeywordId: UNIT_ID,
        date: "2026-12-20",
        items: [
          {
            rank: 1,
            domain: "alpha.de",
            url: "https://alpha.de/a",
            title: "Alpha",
          },
          {
            rank: 4,
            domain: "example.de",
            url: "https://example.de/seo-beratung",
            title: "Example",
          },
        ],
        features: ["people_also_ask"],
        featureItems: [],
        resultCount: 50,
        seResultsCount: 10000,
      },
      {
        serpKeywordId: UNIT_ID,
        date: "2026-12-21",
        items: [
          // alpha.de/a left, beta.de/b entered -> serpMovement MUST be 2!
          {
            rank: 1,
            domain: "beta.de",
            url: "https://beta.de/b",
            title: "Beta",
          },
          {
            rank: 3,
            domain: "example.de",
            url: "https://example.de/seo-beratung",
            title: "Example",
          },
        ],
        features: ["compare_sites", "ai_overview"],
        featureItems: compareItems,
        resultCount: 50,
        seResultsCount: 10000,
      },
      {
        serpKeywordId: UNIT_ID,
        date: "2026-12-22",
        items: [
          {
            rank: 1,
            domain: "beta.de",
            url: "https://beta.de/b",
            title: "Beta",
          },
          {
            rank: 2,
            domain: "example.de",
            url: "https://example.de/seo-beratung",
            title: "Example",
          },
        ],
        features: ["ai_overview"],
        featureItems: [],
        resultCount: 50,
        seResultsCount: 10000,
      },
    ];
    const measurements = rankingRows.map((row) => ({
      serpKeywordId: UNIT_ID,
      date: row.date,
      status: "ok",
      depthRequested: 50,
      depthFetched: 50,
      failedPages: [],
    }));
    const clickRows = [
      { date: "2026-12-21", clicks: 15, impressions: 200, position: 3.1 },
      { date: "2026-12-22", clicks: 0, impressions: 50, position: 2.8 },
    ];

    mocks.trackedCompetitorListByProject.mockResolvedValue([]);
    mocks.serpRankingListHistoryBySerpKeywordIdInRange.mockResolvedValue(
      rankingRows,
    );
    mocks.serpMeasurementListByUnitsInRange.mockResolvedValue(measurements);
    mocks.gscDailyQueryDetailTrendRows.mockResolvedValue(clickRows);

    const response = await getTrackedKeywordHistoryResponse(
      PROJECT_ID,
      domain,
      KEYWORD_CUID,
      "2026-12-21",
      "2026-12-22",
    );

    // Reference calculation
    const cov = coverageOf(measurements, 50);
    const expectedHistory = buildRankHistoryPoints({
      days: rankingRows.map((row) => {
        const items = toItems(row.items);
        const rank = ownRankForDomain(items, domain);
        const covered = cov(row);
        return {
          date: row.date,
          rank,
          unknown: !isPositionKnown(rank, covered),
          short: !covered.complete,
          checkedDepth: covered.checkedDepth,
          items,
          featureCount: toFeatures(row.features).length,
          compareSites: compareSitesDay(row, domain),
        };
      }),
      clicksByDate: new Map([
        ["2026-12-21", 15],
        ["2026-12-22", 0],
      ]),
      trackedCompetitors: [],
      volumeByMonth: monthlySearchesByMonth(makeVolume().monthlySearches),
      fallbackSearchVolume: makeVolume().searchVolume,
      fromDate: "2026-12-21",
    });

    expect(response).toEqual({
      history: expectedHistory,
      spendLimitedDays: ["2026-12-24"],
    });

    // CRITICAL Skeptic guard: serpMovement MUST still be computed when trackedCompetitors is empty!
    expect(response!.history[0]).toMatchObject({
      date: "2026-12-21",
      exactRank: 3,
      serpMovement: 2,
      featureCount: 2,
      compareSitesOnPage: true,
      compareSitesBlockPosition: 3,
      compareSitesOwnPosition: 1,
      gscClicks: 15,
      searchVolume: 2100,
    });
    expect(response!.history[0]).not.toHaveProperty("competitorRanks");
    expect(response!.history[1]).toMatchObject({
      date: "2026-12-22",
      exactRank: 2,
      serpMovement: 0,
      gscClicks: 0,
    });

    // Narrow history projection used (0 calls to full-row listBySerpKeywordIdInRange)
    expect(
      mocks.serpRankingListHistoryBySerpKeywordIdInRange,
    ).toHaveBeenCalledWith(UNIT_ID, "2026-12-15", "2026-12-22", PROJECT_ID);
    expect(mocks.serpRankingListBySerpKeywordIdInRange).not.toHaveBeenCalled();

    // Eliminated duplicate trackedKeywordRepo.findByProjectAndCuid (2 -> 1)
    expect(mocks.trackedKeywordFindByProjectAndCuid).toHaveBeenCalledTimes(1);
    expect(mocks.serpDayWithheldListDates).toHaveBeenCalledWith(
      PROJECT_ID,
      UNIT_ID,
      "2026-12-21",
      "2026-12-22",
    );
  });

  it("populates competitorRanks and skips spendLimitedDays query in getTrackedKeywordHistory", async () => {
    mocks.trackedCompetitorListByProject.mockResolvedValue([
      { domain: "rival.de", label: "Rival" },
    ]);
    mocks.serpRankingListHistoryBySerpKeywordIdInRange.mockResolvedValue([
      {
        serpKeywordId: UNIT_ID,
        date: "2026-12-21",
        items: [
          {
            rank: 2,
            domain: "rival.de",
            url: "https://rival.de/",
            title: "Rival",
          },
          {
            rank: 5,
            domain: "example.de",
            url: "https://example.de/",
            title: "Example",
          },
        ],
        features: [],
        featureItems: [],
        resultCount: 50,
        seResultsCount: 1000,
      },
    ]);
    mocks.serpMeasurementListByUnitsInRange.mockResolvedValue([]);
    mocks.keywordTargetPageFindKeywordQuery.mockResolvedValue(null);

    const history = await getTrackedKeywordHistory(
      PROJECT_ID,
      "example.de",
      KEYWORD_CUID,
      "2026-12-21",
      "2026-12-21",
    );

    expect(history).toHaveLength(1);
    expect(history![0]).toMatchObject({
      exactRank: 5,
      competitorsPresent: 1,
      competitorRanks: [{ domain: "rival.de", label: "Rival", rank: 2 }],
    });
    expect(mocks.serpDayWithheldListDates).not.toHaveBeenCalled();
    expect(mocks.gscDailyQueryDetailTrendRows).not.toHaveBeenCalled();
  });

  it("collapses 10 serial DB waves down to 4 waves in getTrackedKeywordHistoryResponse (3 without GSC query)", async () => {
    const tracker = createWaveTracker();

    mocks.trackedKeywordFindByProjectAndCuid.mockImplementation(
      tracker.track("tracked", () => makeTracked()),
    );
    mocks.serpKeywordFindById.mockImplementation(
      tracker.track("unit", () => makeUnit()),
    );
    mocks.trackedCompetitorListByProject.mockImplementation(
      tracker.track("competitors", () => []),
    );
    mocks.gscPropertyFindByProjectIds.mockImplementation(
      tracker.track("gscProperties", () => [{ id: 701 }]),
    );
    mocks.serpDayWithheldListDates.mockImplementation(
      tracker.track("spendLimitedDays", () => ["2026-12-24"]),
    );
    mocks.serpRankingListHistoryBySerpKeywordIdInRange.mockImplementation(
      tracker.track("rankingRows", () => []),
    );
    mocks.serpMeasurementListByUnitsInRange.mockImplementation(
      tracker.track("measurements", () => []),
    );
    mocks.serpDepthOfProject.mockImplementation(
      tracker.track("depth", () => 50),
    );
    mocks.serpKeywordFindVolumeByUnit.mockImplementation(
      tracker.track("volume", () => makeVolume()),
    );
    mocks.keywordTargetPageFindKeywordQuery.mockImplementation(
      tracker.track("keywordQuery", () => ({ query: "seo beratung münchen" })),
    );
    mocks.gscDailyQueryDetailTrendRows.mockImplementation(
      tracker.track("gscClicks", () => []),
    );

    const response = await getTrackedKeywordHistoryResponse(
      PROJECT_ID,
      "example.de",
      KEYWORD_CUID,
      "2026-12-21",
      "2026-12-27",
    );

    expect(response).not.toBeNull();
    // Collapsed from 10 serial waves to exactly 4 waves!
    expect(tracker.totalWaves).toBe(4);
    expect(tracker.namesInWave(1)).toEqual(["tracked"]);
    expect(new Set(tracker.namesInWave(2))).toEqual(
      new Set(["unit", "competitors", "gscProperties", "spendLimitedDays"]),
    );
    expect(new Set(tracker.namesInWave(3))).toEqual(
      new Set([
        "rankingRows",
        "measurements",
        "depth",
        "volume",
        "keywordQuery",
      ]),
    );
    expect(tracker.namesInWave(4)).toEqual(["gscClicks"]);
    expect(mocks.trackedKeywordFindByProjectAndCuid).toHaveBeenCalledTimes(1);
  });
});
