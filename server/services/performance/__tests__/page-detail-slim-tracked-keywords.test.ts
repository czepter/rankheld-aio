import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  RankingSummaryRow,
  WithOwn,
} from "#server/repositories/serp-own-position.repo";
import type { TrackedKeywordRow } from "#server/repositories/tracked-keyword.repo";
import type { ProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";

const PROJECT_ID = 42;
const PROJECT_CUID = "proj_page_detail";
const USER_ID = "user_1";
const DOMAIN = "example.com";

const FILTERS: ProjectPerformanceRequestFilters = {
  startDate: "2026-04-01",
  endDate: "2026-04-28",
  country: "all",
  compare: "previous",
  brand: "all",
};

const mocks = vi.hoisted(() => ({
  requireProjectAccess: vi.fn(),
  // Pages
  pageListByProjectId: vi.fn(),
  pageFindLatestSitemapMembership: vi.fn(),
  pageFindRecentStatusEvents: vi.fn(),
  // CWV / Google Index / Analytics / GSC
  cwvListByProjectAndPageId: vi.fn(),
  getPageGoogleIndex: vi.fn(),
  getPageAnalytics: vi.fn(),
  gscPropertyFindByProjectIds: vi.fn(),
  gscDailyPageDetailTrendRows: vi.fn(),
  gscDailyQueryPageRowsByPages: vi.fn(),
  unassignedPageRowsByPages: vi.fn(),
  keywordListByNormalizedQueries: vi.fn(),
  // SERP repos used by listTrackedKeywordDtos & listTrackedKeywordBasicPositions
  trackedKeywordListOrdered: vi.fn(),
  trackedKeywordGroupListByProject: vi.fn(),
  trackedKeywordGroupListRules: vi.fn(),
  trackedCompetitorListByProject: vi.fn(),
  serpKeywordFindByIds: vi.fn(),
  serpKeywordFindVolumes: vi.fn(),
  serpOwnPositionListSummariesSince: vi.fn(),
  serpRankingListItemsByUnitDates: vi.fn(),
  serpMeasurementListByUnitsInRange: vi.fn(),
  dataforseoLocationListByCodes: vi.fn(),
  serpDepthOfProject: vi.fn(),
}));

vi.mock("#server/db", () => ({ db: {} }));

vi.mock("#server/services/projects/access", () => ({
  requireProjectAccess: mocks.requireProjectAccess,
}));

vi.mock("#server/repositories/page.repo", () => ({
  listByProjectId: mocks.pageListByProjectId,
  findLatestSitemapMembership: mocks.pageFindLatestSitemapMembership,
  findRecentStatusEvents: mocks.pageFindRecentStatusEvents,
}));

vi.mock("#server/repositories/cwv-run.repo", () => ({
  listByProjectAndPageIdOrderedByCapturedAtDesc:
    mocks.cwvListByProjectAndPageId,
}));

vi.mock("#server/services/performance/google-index", () => ({
  getPageGoogleIndex: mocks.getPageGoogleIndex,
}));

vi.mock("#server/services/analytics/read", () => ({
  getPageAnalytics: mocks.getPageAnalytics,
}));

vi.mock("#server/repositories/gsc-property.repo", () => ({
  findByProjectIds: mocks.gscPropertyFindByProjectIds,
}));

vi.mock("#server/repositories/gsc-daily-page.repo", () => ({
  pageDetailTrendRows: mocks.gscDailyPageDetailTrendRows,
}));

vi.mock("#server/repositories/gsc-daily-query.repo", () => ({
  queryPageRowsByPages: mocks.gscDailyQueryPageRowsByPages,
}));

vi.mock("#server/repositories/unassigned-keyword-page-daily.repo", () => ({
  rowsByPages: mocks.unassignedPageRowsByPages,
}));

vi.mock("#server/repositories/keyword-query.repo", () => ({
  listByNormalizedQueries: mocks.keywordListByNormalizedQueries,
}));

vi.mock("#server/repositories/tracked-keyword.repo", () => ({
  listByProjectOrderedByCreatedAtDesc: mocks.trackedKeywordListOrdered,
}));

vi.mock("#server/repositories/tracked-keyword-group.repo", () => ({
  listByProject: mocks.trackedKeywordGroupListByProject,
  listRulesByGroupIds: mocks.trackedKeywordGroupListRules,
}));

vi.mock("#server/repositories/tracked-competitor.repo", () => ({
  listByProject: mocks.trackedCompetitorListByProject,
}));

vi.mock("#server/repositories/serp-keyword.repo", () => ({
  findByIds: mocks.serpKeywordFindByIds,
  findVolumesByNormalizedKeywords: mocks.serpKeywordFindVolumes,
}));

vi.mock("#server/repositories/serp-own-position.repo", () => ({
  listSummariesSince: mocks.serpOwnPositionListSummariesSince,
}));

vi.mock("#server/repositories/serp-ranking.repo", () => ({
  recentRankingsLowerBound: () => "2026-01-28",
  listItemsByUnitDates: mocks.serpRankingListItemsByUnitDates,
}));

vi.mock("#server/repositories/serp-measurement.repo", () => ({
  listByUnitsInRange: mocks.serpMeasurementListByUnitsInRange,
}));

vi.mock("#server/repositories/dataforseo-location.repo", () => ({
  listByCodes: mocks.dataforseoLocationListByCodes,
}));

vi.mock("#server/services/serp/depth", () => ({
  serpDepthOfProject: mocks.serpDepthOfProject,
}));

const { getProjectPageDetail } = await import("../page-detail");
const { listTrackedKeywordBasicPositions, listTrackedKeywordDtos } =
  await import("#server/services/serp/list");

function makeTrackedKeyword(
  overrides: Partial<TrackedKeywordRow> & {
    id: number;
    cuid: string;
    serpKeywordId: number;
    keyword: string;
  },
): TrackedKeywordRow {
  return {
    projectId: PROJECT_ID,
    normalizedKeyword: overrides.keyword.toLowerCase(),
    source: "manual",
    targetPageId: null,
    targetPageUrl: null,
    groupId: null,
    active: true,
    fetchFrequency: "high",
    activatedAt: new Date("2026-01-01T00:00:00Z"),
    alertEvaluatedThrough: null,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  };
}

function makeSummaryRow(
  serpKeywordId: number,
  date: string,
  rank: number | null,
  url: string | null,
  resultCount = 50,
): WithOwn<RankingSummaryRow> {
  return {
    serpKeywordId,
    date,
    features: [],
    fetchedAt: new Date(`${date}T06:00:00Z`),
    resultCount,
    seResultsCount: 1000,
    own: {
      rank,
      url,
      title: rank !== null ? `Title ${serpKeywordId}` : null,
      duplicateUrls: [],
    },
  };
}

function makeFixtureData() {
  const pages = [
    {
      id: 101,
      cuid: "page_guide",
      url: "https://example.com/guide",
      title: "Guide",
      canonicalUrl: null,
      statusCode: 200,
      firstSeenDate: "2025-11-01",
      createdAt: new Date("2025-11-01T00:00:00Z"),
      metaRobots: null,
      robotsBlocked: false,
      finalStatusCode: 200,
      redirectCount: 0,
      xRobotsTag: null,
      lastStatusCheckAt: new Date("2026-04-28T00:00:00Z"),
    },
    {
      id: 102,
      cuid: "page_guide_slash",
      url: "https://example.com/guide/",
      title: "Guide Slash",
      canonicalUrl: "https://example.com/guide",
      statusCode: 200,
      firstSeenDate: "2025-11-02",
      createdAt: new Date("2025-11-02T00:00:00Z"),
      metaRobots: null,
      robotsBlocked: false,
      finalStatusCode: 200,
      redirectCount: 0,
      xRobotsTag: null,
      lastStatusCheckAt: new Date("2026-04-28T00:00:00Z"),
    },
    {
      id: 103,
      cuid: "page_other",
      url: "https://example.com/other",
      title: "Other",
      canonicalUrl: null,
      statusCode: 200,
      firstSeenDate: "2025-11-03",
      createdAt: new Date("2025-11-03T00:00:00Z"),
      metaRobots: null,
      robotsBlocked: false,
      finalStatusCode: 200,
      redirectCount: 0,
      xRobotsTag: null,
      lastStatusCheckAt: new Date("2026-04-28T00:00:00Z"),
    },
  ];

  // Ordered newest first (createdAt DESC), mixing active and inactive keywords.
  const trackedKeywords: TrackedKeywordRow[] = [
    // 1. Active keyword ranking directly on canonical URL (4 vs prev 9 => +5)
    makeTrackedKeyword({
      id: 1,
      cuid: "tk_active_direct",
      serpKeywordId: 1001,
      keyword: "seo guide",
      active: true,
      targetPageUrl: "https://example.com/guide",
      groupId: 50,
      createdAt: new Date("2026-04-10T00:00:00Z"),
    }),
    // 2. INACTIVE keyword ranking on equivalent URL (/guide/), with an intervening
    //    partial/unknown miss day that pickLatestTwo skips (7 vs older known 12 => +5).
    makeTrackedKeyword({
      id: 2,
      cuid: "tk_inactive_ranked",
      serpKeywordId: 1002,
      keyword: "paused guide keyword",
      active: false,
      targetPageUrl: null,
      createdAt: new Date("2026-04-09T00:00:00Z"),
    }),
    // 3. Active keyword whose previous day was a FULL known miss (rank null at depth 50),
    //    so change MUST be null rather than comparing against an even older rank 15.
    makeTrackedKeyword({
      id: 3,
      cuid: "tk_after_known_miss",
      serpKeywordId: 1003,
      keyword: "reentered guide",
      active: true,
      targetPageUrl: "https://example.com/guide",
      createdAt: new Date("2026-04-08T00:00:00Z"),
    }),
    // 4. INACTIVE keyword linked only via targetPageUrl with no ranking measurements yet.
    makeTrackedKeyword({
      id: 4,
      cuid: "tk_inactive_unmeasured",
      serpKeywordId: 1004,
      keyword: "paused unmeasured target",
      active: false,
      targetPageUrl: "https://example.com/guide",
      createdAt: new Date("2026-04-07T00:00:00Z"),
    }),
    // 5. Active keyword ranking on another page (must be excluded by page-detail).
    makeTrackedKeyword({
      id: 5,
      cuid: "tk_other_page",
      serpKeywordId: 1005,
      keyword: "other topic",
      active: true,
      targetPageUrl: "https://example.com/other",
      createdAt: new Date("2026-04-06T00:00:00Z"),
    }),
  ];

  // Ordered newest first per unit, matching serpOwnPositionRepo.listSummariesSince.
  const summaryRows: WithOwn<RankingSummaryRow>[] = [
    // Unit 1001: 4 today, 9 yesterday
    makeSummaryRow(1001, "2026-04-28", 4, "https://example.com/guide"),
    makeSummaryRow(1001, "2026-04-27", 9, "https://example.com/guide"),
    // Unit 1002 (inactive): 7 today, partial miss yesterday (unknown), 12 two days ago
    makeSummaryRow(1002, "2026-04-28", 7, "https://example.com/guide/"),
    makeSummaryRow(1002, "2026-04-27", null, null, 20),
    makeSummaryRow(1002, "2026-04-26", 12, "https://example.com/guide/"),
    // Unit 1003: 6 today, full known miss yesterday (depth 50), 15 two days ago
    makeSummaryRow(1003, "2026-04-28", 6, "https://example.com/guide"),
    makeSummaryRow(1003, "2026-04-27", null, null, 50),
    makeSummaryRow(1003, "2026-04-26", 15, "https://example.com/guide"),
    // Unit 1005 (other page): 2 today, 3 yesterday
    makeSummaryRow(1005, "2026-04-28", 2, "https://example.com/other"),
    makeSummaryRow(1005, "2026-04-27", 3, "https://example.com/other"),
  ];

  const measurements = [
    {
      serpKeywordId: 1001,
      date: "2026-04-28",
      status: "ok",
      depthRequested: 50,
      depthFetched: 50,
      failedPages: [],
    },
    {
      serpKeywordId: 1001,
      date: "2026-04-27",
      status: "ok",
      depthRequested: 50,
      depthFetched: 50,
      failedPages: [],
    },
    {
      serpKeywordId: 1002,
      date: "2026-04-28",
      status: "ok",
      depthRequested: 50,
      depthFetched: 50,
      failedPages: [],
    },
    {
      serpKeywordId: 1002,
      date: "2026-04-27",
      status: "partial",
      depthRequested: 50,
      depthFetched: 20,
      failedPages: [3, 4, 5],
    },
    {
      serpKeywordId: 1002,
      date: "2026-04-26",
      status: "ok",
      depthRequested: 50,
      depthFetched: 50,
      failedPages: [],
    },
    {
      serpKeywordId: 1003,
      date: "2026-04-28",
      status: "ok",
      depthRequested: 50,
      depthFetched: 50,
      failedPages: [],
    },
    {
      serpKeywordId: 1003,
      date: "2026-04-27",
      status: "ok",
      depthRequested: 50,
      depthFetched: 50,
      failedPages: [],
    },
    {
      serpKeywordId: 1003,
      date: "2026-04-26",
      status: "ok",
      depthRequested: 50,
      depthFetched: 50,
      failedPages: [],
    },
    {
      serpKeywordId: 1005,
      date: "2026-04-28",
      status: "ok",
      depthRequested: 50,
      depthFetched: 50,
      failedPages: [],
    },
    {
      serpKeywordId: 1005,
      date: "2026-04-27",
      status: "ok",
      depthRequested: 50,
      depthFetched: 50,
      failedPages: [],
    },
  ];

  const competitors = [
    {
      id: 1,
      cuid: "comp_1",
      projectId: PROJECT_ID,
      domain: "rival.de",
      name: "Rival",
      createdAt: new Date("2026-01-01T00:00:00Z"),
    },
  ];

  const serpUnits = trackedKeywords.map((t) => ({
    id: t.serpKeywordId,
    keyword: t.keyword,
    normalizedKeyword: t.normalizedKeyword,
    device: "desktop",
    locationCode: 2276,
    languageCode: "de",
  }));

  const volumes = serpUnits.map((u) => ({
    normalizedKeyword: u.normalizedKeyword,
    locationCode: u.locationCode,
    languageCode: u.languageCode,
    searchVolume: 500,
  }));

  return {
    pages,
    trackedKeywords,
    summaryRows,
    measurements,
    competitors,
    serpUnits,
    volumes,
  };
}

function snapshotRepoCallCounts() {
  return {
    pageListByProjectId: mocks.pageListByProjectId.mock.calls.length,
    trackedKeywordListOrdered:
      mocks.trackedKeywordListOrdered.mock.calls.length,
    trackedKeywordGroupListByProject:
      mocks.trackedKeywordGroupListByProject.mock.calls.length,
    trackedKeywordGroupListRules:
      mocks.trackedKeywordGroupListRules.mock.calls.length,
    trackedCompetitorListByProject:
      mocks.trackedCompetitorListByProject.mock.calls.length,
    serpKeywordFindByIds: mocks.serpKeywordFindByIds.mock.calls.length,
    serpKeywordFindVolumes: mocks.serpKeywordFindVolumes.mock.calls.length,
    serpOwnPositionListSummariesSince:
      mocks.serpOwnPositionListSummariesSince.mock.calls.length,
    serpRankingListItemsByUnitDates:
      mocks.serpRankingListItemsByUnitDates.mock.calls.length,
    serpMeasurementListByUnitsInRange:
      mocks.serpMeasurementListByUnitsInRange.mock.calls.length,
    dataforseoLocationListByCodes:
      mocks.dataforseoLocationListByCodes.mock.calls.length,
    serpDepthOfProject: mocks.serpDepthOfProject.mock.calls.length,
  };
}

function resetCallCounts() {
  for (const fn of Object.values(mocks)) fn.mockClear();
}

describe("getProjectPageDetail slim tracked keywords & parallel waves", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const fixture = makeFixtureData();

    mocks.requireProjectAccess.mockResolvedValue({
      id: PROJECT_ID,
      cuid: PROJECT_CUID,
      rootUrl: `https://${DOMAIN}`,
    });
    mocks.pageListByProjectId.mockResolvedValue(fixture.pages);
    mocks.pageFindLatestSitemapMembership.mockResolvedValue({
      sitemapId: 9,
      url: "https://example.com/guide",
    });
    mocks.pageFindRecentStatusEvents.mockResolvedValue([]);
    mocks.cwvListByProjectAndPageId.mockResolvedValue([]);
    mocks.getPageGoogleIndex.mockResolvedValue(null);
    mocks.getPageAnalytics.mockResolvedValue(null);
    mocks.gscPropertyFindByProjectIds.mockResolvedValue([{ id: 10 }]);
    mocks.gscDailyPageDetailTrendRows.mockResolvedValue([]);
    mocks.gscDailyQueryPageRowsByPages.mockResolvedValue([]);
    mocks.unassignedPageRowsByPages.mockResolvedValue([]);
    mocks.keywordListByNormalizedQueries.mockResolvedValue([]);

    mocks.trackedKeywordListOrdered.mockResolvedValue(fixture.trackedKeywords);
    mocks.trackedKeywordGroupListByProject.mockResolvedValue([
      {
        id: 50,
        cuid: "grp_1",
        projectId: PROJECT_ID,
        name: "Guides",
        createdAt: new Date("2026-01-01T00:00:00Z"),
      },
    ]);
    mocks.trackedKeywordGroupListRules.mockResolvedValue([]);
    mocks.trackedCompetitorListByProject.mockResolvedValue(fixture.competitors);
    mocks.serpKeywordFindByIds.mockResolvedValue(fixture.serpUnits);
    mocks.serpKeywordFindVolumes.mockResolvedValue(fixture.volumes);
    mocks.serpOwnPositionListSummariesSince.mockResolvedValue(
      fixture.summaryRows,
    );
    mocks.serpRankingListItemsByUnitDates.mockResolvedValue([
      {
        serpKeywordId: 1001,
        date: "2026-04-28",
        items: [
          {
            rank: 1,
            domain: "rival.de",
            url: "https://rival.de/guide",
            title: "Rival",
          },
        ],
      },
    ]);
    mocks.serpMeasurementListByUnitsInRange.mockResolvedValue(
      fixture.measurements,
    );
    mocks.dataforseoLocationListByCodes.mockResolvedValue([
      { locationCode: 2276, locationName: "Germany" },
    ]);
    mocks.serpDepthOfProject.mockResolvedValue(50);
  });

  it("matches listTrackedKeywordDtos-based getProjectPageDetail exactly (including inactive keywords and when competitors exist) while eliminating 8 redundant SERP/page queries", async () => {
    const equivalentPageUrls = [
      "https://example.com/guide",
      "https://example.com/guide/",
    ];

    // BEFORE: simulate the legacy page-detail call path (pageRepo + full listTrackedKeywordDtos)
    resetCallCounts();
    await mocks.pageListByProjectId(PROJECT_ID);
    const fullDtos = await listTrackedKeywordDtos(PROJECT_ID, DOMAIN);
    const legacySerpKeywords = fullDtos
      .filter(
        (keyword) =>
          (keyword.rankingUrl &&
            equivalentPageUrls.includes(keyword.rankingUrl)) ||
          (keyword.targetPageUrl &&
            equivalentPageUrls.includes(keyword.targetPageUrl)),
      )
      .map((keyword) => ({
        id: keyword.id,
        keyword: keyword.keyword,
        position: keyword.position,
        change: keyword.change,
        rankingUrl: keyword.rankingUrl,
        targetPageUrl: keyword.targetPageUrl,
      }))
      .sort((a, b) => (a.position ?? Infinity) - (b.position ?? Infinity));
    const beforeCounts = snapshotRepoCallCounts();

    // AFTER: actual getProjectPageDetail using listTrackedKeywordBasicPositions
    resetCallCounts();
    const detail = await getProjectPageDetail(
      USER_ID,
      PROJECT_CUID,
      "page_guide",
      FILTERS,
    );
    const afterCounts = snapshotRepoCallCounts();

    // Exact parity with legacy output — including both inactive keywords and coverage-aware deltas
    expect(detail.serpKeywords).toEqual(legacySerpKeywords);
    expect(detail.serpKeywords).toEqual([
      {
        id: "tk_active_direct",
        keyword: "seo guide",
        position: 4,
        change: 5,
        rankingUrl: "https://example.com/guide",
        targetPageUrl: "https://example.com/guide",
      },
      {
        id: "tk_after_known_miss",
        keyword: "reentered guide",
        position: 6,
        change: null,
        rankingUrl: "https://example.com/guide",
        targetPageUrl: "https://example.com/guide",
      },
      {
        id: "tk_inactive_ranked",
        keyword: "paused guide keyword",
        position: 7,
        change: 5,
        rankingUrl: "https://example.com/guide/",
        targetPageUrl: null,
      },
      {
        id: "tk_inactive_unmeasured",
        keyword: "paused unmeasured target",
        position: null,
        change: null,
        rankingUrl: null,
        targetPageUrl: "https://example.com/guide",
      },
    ]);

    // Exact before vs after repo query counts
    expect(beforeCounts).toEqual({
      pageListByProjectId: 2,
      trackedKeywordListOrdered: 1,
      trackedKeywordGroupListByProject: 1,
      trackedKeywordGroupListRules: 1,
      trackedCompetitorListByProject: 1,
      serpKeywordFindByIds: 1,
      serpKeywordFindVolumes: 1,
      serpOwnPositionListSummariesSince: 1,
      serpRankingListItemsByUnitDates: 1,
      serpMeasurementListByUnitsInRange: 1,
      dataforseoLocationListByCodes: 1,
      serpDepthOfProject: 1,
    });
    expect(afterCounts).toEqual({
      pageListByProjectId: 1,
      trackedKeywordListOrdered: 1,
      trackedKeywordGroupListByProject: 0,
      trackedKeywordGroupListRules: 0,
      trackedCompetitorListByProject: 0,
      serpKeywordFindByIds: 0,
      serpKeywordFindVolumes: 0,
      serpOwnPositionListSummariesSince: 1,
      serpRankingListItemsByUnitDates: 0,
      serpMeasurementListByUnitsInRange: 1,
      dataforseoLocationListByCodes: 0,
      serpDepthOfProject: 1,
    });

    // Also verify 1:1 parity across ALL tracked keywords (including non-matching pages)
    const slimAll = await listTrackedKeywordBasicPositions(PROJECT_ID, DOMAIN);
    expect(slimAll).toEqual(
      fullDtos.map((k) => ({
        id: k.id,
        keyword: k.keyword,
        position: k.position,
        change: k.change,
        rankingUrl: k.rankingUrl,
        targetPageUrl: k.targetPageUrl,
      })),
    );
  });

  it("returns empty array immediately when project has no tracked keywords", async () => {
    mocks.trackedKeywordListOrdered.mockResolvedValue([]);
    resetCallCounts();

    const result = await listTrackedKeywordBasicPositions(PROJECT_ID, DOMAIN);

    expect(result).toEqual([]);
    expect(mocks.trackedKeywordListOrdered).toHaveBeenCalledTimes(1);
    expect(mocks.serpOwnPositionListSummariesSince).not.toHaveBeenCalled();
    expect(mocks.serpMeasurementListByUnitsInRange).not.toHaveBeenCalled();
    expect(mocks.serpDepthOfProject).not.toHaveBeenCalled();
  });

  it("runs all 7 non-hypertable page-detail reads in one parallel wave and keeps GSC hypertable concurrency <= 2", async () => {
    let wave3InFlight = 0;
    let wave3MaxInFlight = 0;
    let gscInFlight = 0;
    let gscMaxInFlight = 0;
    let gscTotalCalls = 0;

    const trackWave3 =
      <T>(value: T) =>
      async () => {
        wave3InFlight += 1;
        wave3MaxInFlight = Math.max(wave3MaxInFlight, wave3InFlight);
        await new Promise((resolve) => setTimeout(resolve, 10));
        wave3InFlight -= 1;
        return value;
      };

    const trackGsc =
      <T>(value: T) =>
      async () => {
        // Non-hypertable wave 3 must have completed before GSC hypertable queries start
        expect(wave3InFlight).toBe(0);
        gscTotalCalls += 1;
        gscInFlight += 1;
        gscMaxInFlight = Math.max(gscMaxInFlight, gscInFlight);
        await new Promise((resolve) => setTimeout(resolve, 10));
        gscInFlight -= 1;
        return value;
      };

    mocks.cwvListByProjectAndPageId.mockImplementation(trackWave3([]));
    mocks.trackedKeywordListOrdered.mockImplementation(trackWave3([]));
    mocks.pageFindLatestSitemapMembership.mockImplementation(
      trackWave3(undefined),
    );
    mocks.pageFindRecentStatusEvents.mockImplementation(trackWave3([]));
    mocks.getPageGoogleIndex.mockImplementation(trackWave3(null));
    mocks.getPageAnalytics.mockImplementation(trackWave3(null));
    mocks.gscPropertyFindByProjectIds.mockImplementation(
      trackWave3([{ id: 10 }]),
    );

    mocks.gscDailyPageDetailTrendRows.mockImplementation(trackGsc([]));
    mocks.gscDailyQueryPageRowsByPages.mockImplementation(trackGsc([]));
    mocks.unassignedPageRowsByPages.mockImplementation(trackGsc([]));

    await getProjectPageDetail(USER_ID, PROJECT_CUID, "page_guide", FILTERS);

    // All 7 independent non-hypertable reads run concurrently in 1 wave (down from 7 sequential waves)
    expect(wave3MaxInFlight).toBe(7);
    // All 6 GSC hypertable queries run bounded at concurrency === 2 (3 waves instead of 6 sequential waves)
    expect(gscTotalCalls).toBe(6);
    expect(gscMaxInFlight).toBeLessThanOrEqual(2);
    expect(gscMaxInFlight).toBe(2);
  });

  it("skips unassigned GSC queries when country filter is not 'all' and still bounds GSC concurrency to 2", async () => {
    let gscInFlight = 0;
    let gscMaxInFlight = 0;
    let gscTotalCalls = 0;

    const trackGsc =
      <T>(value: T) =>
      async () => {
        gscTotalCalls += 1;
        gscInFlight += 1;
        gscMaxInFlight = Math.max(gscMaxInFlight, gscInFlight);
        await new Promise((resolve) => setTimeout(resolve, 10));
        gscInFlight -= 1;
        return value;
      };

    mocks.gscDailyPageDetailTrendRows.mockImplementation(trackGsc([]));
    mocks.gscDailyQueryPageRowsByPages.mockImplementation(trackGsc([]));

    await getProjectPageDetail(USER_ID, PROJECT_CUID, "page_guide", {
      ...FILTERS,
      country: "DEU",
    });

    expect(mocks.unassignedPageRowsByPages).not.toHaveBeenCalled();
    expect(gscTotalCalls).toBe(4);
    expect(gscMaxInFlight).toBeLessThanOrEqual(2);
    expect(gscMaxInFlight).toBe(2);
  });

  it("throws 404 before issuing Wave 3 reads when page slug does not exist", async () => {
    await expect(
      getProjectPageDetail(USER_ID, PROJECT_CUID, "nonexistent_slug", FILTERS),
    ).rejects.toMatchObject({ statusCode: 404 });

    expect(mocks.pageListByProjectId).toHaveBeenCalledTimes(1);
    expect(mocks.cwvListByProjectAndPageId).not.toHaveBeenCalled();
    expect(mocks.trackedKeywordListOrdered).not.toHaveBeenCalled();
    expect(mocks.pageFindLatestSitemapMembership).not.toHaveBeenCalled();
    expect(mocks.pageFindRecentStatusEvents).not.toHaveBeenCalled();
    expect(mocks.getPageGoogleIndex).not.toHaveBeenCalled();
    expect(mocks.getPageAnalytics).not.toHaveBeenCalled();
    expect(mocks.gscPropertyFindByProjectIds).not.toHaveBeenCalled();
  });
});
