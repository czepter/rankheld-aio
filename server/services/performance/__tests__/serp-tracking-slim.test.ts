import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  RangeRow,
  RankingSummaryRow,
  WithOwn,
} from "#server/repositories/serp-own-position.repo";
import type { TrackedKeywordRow } from "#server/repositories/tracked-keyword.repo";
import { ServiceError } from "#server/services/errors";

const PROJECT_ID = 55;
const PROJECT_CUID = "proj_perf_slim";
const USER_ID = "user_1";
const DOMAIN = "example.com";

const mocks = vi.hoisted(() => ({
  requireProjectAccess: vi.fn(),
  // GSC repos for striking-distance
  gscPropertyFindByProjectIds: vi.fn(),
  gscDailyLatestDateInRange: vi.fn(),
  gscDailyQueryDetailTrendRows: vi.fn(),
  gscDailyAggregatedQueryPagesByQueries: vi.fn(),
  // Page facts dependencies
  pageListByProjectId: vi.fn(),
  getPageCheck: vi.fn(),
  getPageLighthouse: vi.fn(),
  getPageGoogleIndex: vi.fn(),
  // SERP repos
  trackedKeywordListOrdered: vi.fn(),
  trackedKeywordListActiveUnitsByNormalizedKeyword: vi.fn(),
  trackedKeywordGroupListByProject: vi.fn(),
  trackedKeywordGroupListRules: vi.fn(),
  trackedCompetitorListByProject: vi.fn(),
  serpKeywordFindByIds: vi.fn(),
  serpKeywordFindVolumes: vi.fn(),
  serpOwnPositionListSummariesSince: vi.fn(),
  serpOwnPositionListRange: vi.fn(),
  serpRankingListItemsByUnitDates: vi.fn(),
  serpMeasurementListByUnitsInRange: vi.fn(),
  dataforseoLocationListByCodes: vi.fn(),
  serpDepthOfProject: vi.fn(),
}));

vi.mock("#server/db", () => ({ db: {} }));

vi.mock("#server/services/projects/access", () => ({
  requireProjectAccess: mocks.requireProjectAccess,
}));

vi.mock("#server/repositories/gsc-property.repo", () => ({
  findByProjectIds: mocks.gscPropertyFindByProjectIds,
}));

vi.mock("#server/repositories/gsc-daily.repo", () => ({
  latestDateInRange: mocks.gscDailyLatestDateInRange,
}));

vi.mock("#server/repositories/gsc-daily-query.repo", () => ({
  queryDetailTrendRows: mocks.gscDailyQueryDetailTrendRows,
  aggregatedQueryPagesByQueries: mocks.gscDailyAggregatedQueryPagesByQueries,
}));

vi.mock("#server/repositories/page.repo", () => ({
  listByProjectId: mocks.pageListByProjectId,
}));

vi.mock("#server/services/website-check/page-detail", () => ({
  getPageCheck: mocks.getPageCheck,
}));

vi.mock("#server/services/cwv/lighthouse-detail", () => ({
  getPageLighthouse: mocks.getPageLighthouse,
}));

vi.mock("#server/services/performance/google-index", () => ({
  getPageGoogleIndex: mocks.getPageGoogleIndex,
}));

vi.mock("#server/repositories/tracked-keyword.repo", () => ({
  listByProjectOrderedByCreatedAtDesc: mocks.trackedKeywordListOrdered,
  listActiveUnitsByNormalizedKeyword:
    mocks.trackedKeywordListActiveUnitsByNormalizedKeyword,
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
  listRange: mocks.serpOwnPositionListRange,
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

const { loadTrackedMarkets } = await import("../serp-tracking");
const { getStrikingDistanceQueryDetail } = await import("../striking-distance");
const { getPageFacts } = await import("../page-facts");
const { marketsInBand, scoreMarkets } =
  await import("../serp-opportunities-helpers");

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
  fetchedAtIso = `${date}T06:00:00Z`,
): WithOwn<RankingSummaryRow> {
  return {
    serpKeywordId,
    date,
    features: [],
    fetchedAt: new Date(fetchedAtIso),
    resultCount: 50,
    seResultsCount: 1000,
    own: {
      rank,
      url,
      title: rank !== null ? `Title ${serpKeywordId}` : null,
      duplicateUrls: [],
    },
  };
}

function makeRangeRow(
  serpKeywordId: number,
  date: string,
  rank: number | null,
): WithOwn<RangeRow> {
  return {
    serpKeywordId,
    date,
    resultCount: 50,
    seResultsCount: 1000,
    own: {
      rank,
      url: rank !== null ? "https://example.com/guide" : null,
      title: rank !== null ? "Guide" : null,
      duplicateUrls: [],
    },
  };
}

describe("loadTrackedMarkets, getStrikingDistanceQueryDetail, and getPageFacts slim SERP reads", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.requireProjectAccess.mockResolvedValue({
      id: PROJECT_ID,
      cuid: PROJECT_CUID,
      rootUrl: `https://${DOMAIN}`,
    });
    mocks.gscPropertyFindByProjectIds.mockResolvedValue([
      { id: 10, lastSyncAt: new Date("2026-04-28T05:00:00Z") },
    ]);
    mocks.gscDailyLatestDateInRange.mockResolvedValue("2026-04-28");
    mocks.gscDailyQueryDetailTrendRows.mockResolvedValue([]);
    mocks.gscDailyAggregatedQueryPagesByQueries.mockResolvedValue([]);
    mocks.getPageCheck.mockRejectedValue(new ServiceError(404, "Not audited"));
    mocks.getPageLighthouse.mockResolvedValue({ measured: false });
    mocks.getPageGoogleIndex.mockResolvedValue(null);
    mocks.serpDepthOfProject.mockResolvedValue(50);
    mocks.serpMeasurementListByUnitsInRange.mockResolvedValue([]);
  });

  it("loadTrackedMarkets skips tracked_competitors and serp_rankings.items while preserving rankingPage, locationName, groupId/groupName, and searchVolume for serp-opportunities", async () => {
    const trackedKeywords: TrackedKeywordRow[] = [
      makeTrackedKeyword({
        id: 1,
        cuid: "tk_opp_1",
        serpKeywordId: 201,
        keyword: "seo checklist",
        groupId: 10,
      }),
    ];
    mocks.trackedKeywordListOrdered.mockResolvedValue(trackedKeywords);
    mocks.trackedKeywordGroupListByProject.mockResolvedValue([
      {
        id: 10,
        cuid: "grp_guides",
        projectId: PROJECT_ID,
        name: "Guides",
        createdAt: new Date("2026-01-01T00:00:00Z"),
      },
    ]);
    mocks.trackedKeywordGroupListRules.mockResolvedValue([]);
    mocks.pageListByProjectId.mockResolvedValue([
      {
        id: 1,
        cuid: "page_checklist",
        url: "https://example.com/checklist",
        title: "SEO Checklist",
        canonicalUrl: null,
      },
    ]);
    mocks.serpKeywordFindByIds.mockResolvedValue([
      {
        id: 201,
        keyword: "seo checklist",
        normalizedKeyword: "seo checklist",
        device: "desktop",
        locationCode: 2276,
        languageCode: "de",
      },
    ]);
    mocks.serpKeywordFindVolumes.mockResolvedValue([
      {
        normalizedKeyword: "seo checklist",
        locationCode: 2276,
        languageCode: "de",
        searchVolume: 2400,
      },
    ]);
    mocks.dataforseoLocationListByCodes.mockResolvedValue([
      { locationCode: 2276, locationName: "Germany" },
    ]);
    mocks.serpOwnPositionListSummariesSince.mockResolvedValue([
      makeSummaryRow(201, "2026-04-28", 7, "https://example.com/checklist"),
      makeSummaryRow(201, "2026-04-27", 11, "https://example.com/checklist"),
    ]);

    const loaded = await loadTrackedMarkets({ id: PROJECT_ID, domain: DOMAIN });

    // 0 competitor or top-100 SERP JSONB queries!
    expect(mocks.trackedCompetitorListByProject).not.toHaveBeenCalled();
    expect(mocks.serpRankingListItemsByUnitDates).not.toHaveBeenCalled();

    // All fields required by serp-opportunities.ts are preserved!
    expect(loaded.markets).toHaveLength(1);
    const [market] = loaded.markets;
    expect(market?.locationName).toBe("Germany");
    expect(market?.groupId).toBe("grp_guides");
    expect(market?.groupName).toBe("Guides");
    expect(market?.desktop?.searchVolume).toBe(2400);
    expect(market?.desktop?.rankingPage?.id).toBe("page_checklist");

    const scored = scoreMarkets(marketsInBand(loaded.markets), {
      values: null,
      analyticsConnected: false,
    });
    expect(scored).toHaveLength(1);
    expect(scored[0]).toMatchObject({
      keyword: "seo checklist",
      locationName: "Germany",
      groupId: "grp_guides",
      groupName: "Guides",
      searchVolume: 2400,
      rankingPageId: "page_checklist",
      bestPosition: 7,
    });
  });

  it("getStrikingDistanceQueryDetail makes 1 scoped lookup query (0 listSummariesSince, 0 full-project loads) when <=1 active desktop market exists", async () => {
    // 1 active desktop unit + 1 active mobile unit (mobile must be ignored)
    mocks.trackedKeywordListActiveUnitsByNormalizedKeyword.mockResolvedValue([
      {
        id: "tk_de_desktop",
        serpKeywordId: 301,
        keyword: "seo guide",
        device: "desktop",
        locationCode: 2276,
        languageCode: "de",
      },
      {
        id: "tk_de_mobile",
        serpKeywordId: 302,
        keyword: "seo guide",
        device: "mobile",
        locationCode: 2276,
        languageCode: "de",
      },
    ]);
    mocks.serpOwnPositionListRange.mockResolvedValue([
      makeRangeRow(301, "2026-04-28", 8),
    ]);

    const detail = await getStrikingDistanceQueryDetail(
      USER_ID,
      PROJECT_CUID,
      "  SEO   Guide ",
      { country: "all" },
      new Date("2026-04-28T12:00:00Z"),
    );

    expect(detail.serpPositions).toEqual({
      desktop: [{ date: "2026-04-28", position: 8 }],
    });
    // 1 scoped lookup; 0 ranking summaries needed to disambiguate; 0 full-project loads!
    expect(
      mocks.trackedKeywordListActiveUnitsByNormalizedKeyword,
    ).toHaveBeenCalledTimes(1);
    expect(
      mocks.trackedKeywordListActiveUnitsByNormalizedKeyword,
    ).toHaveBeenCalledWith(PROJECT_ID, "seo guide");
    expect(mocks.serpOwnPositionListSummariesSince).not.toHaveBeenCalled();
    expect(mocks.trackedKeywordListOrdered).not.toHaveBeenCalled();
    expect(mocks.trackedCompetitorListByProject).not.toHaveBeenCalled();
    expect(mocks.serpRankingListItemsByUnitDates).not.toHaveBeenCalled();
    expect(mocks.serpOwnPositionListRange).toHaveBeenCalledWith(
      [301],
      DOMAIN,
      expect.any(String),
      "2026-04-28",
      PROJECT_ID,
    );
  });

  it("getStrikingDistanceQueryDetail returns desktop: null with 1 scoped query and 0 ranking queries when keyword is not tracked", async () => {
    mocks.trackedKeywordListActiveUnitsByNormalizedKeyword.mockResolvedValue(
      [],
    );

    const detail = await getStrikingDistanceQueryDetail(
      USER_ID,
      PROJECT_CUID,
      "untracked query",
      { country: "all" },
      new Date("2026-04-28T12:00:00Z"),
    );

    expect(detail.serpPositions).toEqual({ desktop: null });
    expect(
      mocks.trackedKeywordListActiveUnitsByNormalizedKeyword,
    ).toHaveBeenCalledTimes(1);
    expect(mocks.serpOwnPositionListSummariesSince).not.toHaveBeenCalled();
    expect(mocks.serpOwnPositionListRange).not.toHaveBeenCalled();
    expect(mocks.trackedKeywordListOrdered).not.toHaveBeenCalled();
  });

  it("getStrikingDistanceQueryDetail scopes listSummariesSince to only the query's multi-market units and picks the most recently fetched market", async () => {
    // Ordered createdAt DESC: DE is newer, AT is older — but AT was measured more recently.
    mocks.trackedKeywordListActiveUnitsByNormalizedKeyword.mockResolvedValue([
      {
        id: "tk_de",
        serpKeywordId: 401,
        keyword: "seo guide",
        device: "desktop",
        locationCode: 2276,
        languageCode: "de",
      },
      {
        id: "tk_at",
        serpKeywordId: 402,
        keyword: "seo guide",
        device: "desktop",
        locationCode: 2040,
        languageCode: "de",
      },
    ]);
    mocks.serpOwnPositionListSummariesSince.mockResolvedValue([
      makeSummaryRow(
        402,
        "2026-04-28",
        6,
        "https://example.com/guide",
        "2026-04-28T09:00:00Z",
      ),
      makeSummaryRow(
        401,
        "2026-04-28",
        9,
        "https://example.com/guide",
        "2026-04-28T06:00:00Z",
      ),
    ]);
    mocks.serpOwnPositionListRange.mockResolvedValue([
      makeRangeRow(402, "2026-04-28", 6),
    ]);

    const detail = await getStrikingDistanceQueryDetail(
      USER_ID,
      PROJECT_CUID,
      "seo guide",
      { country: "all" },
      new Date("2026-04-28T12:00:00Z"),
    );

    expect(detail.serpPositions).toEqual({
      desktop: [{ date: "2026-04-28", position: 6 }],
    });
    // Exactly 2 scoped market-lookup queries, 0 full-project loads!
    expect(
      mocks.trackedKeywordListActiveUnitsByNormalizedKeyword,
    ).toHaveBeenCalledTimes(1);
    expect(mocks.serpOwnPositionListSummariesSince).toHaveBeenCalledTimes(1);
    expect(mocks.serpOwnPositionListSummariesSince).toHaveBeenCalledWith(
      [401, 402],
      DOMAIN,
      "2026-01-28",
      PROJECT_ID,
    );
    expect(mocks.serpOwnPositionListRange).toHaveBeenCalledWith(
      [402],
      DOMAIN,
      expect.any(String),
      "2026-04-28",
      PROJECT_ID,
    );
    expect(mocks.trackedKeywordListOrdered).not.toHaveBeenCalled();
    expect(mocks.serpRankingListItemsByUnitDates).not.toHaveBeenCalled();
  });

  it("getStrikingDistanceQueryDetail preserves createdAt DESC first-seen tie-break on equal fetchedAt (matching marketsByQuery)", async () => {
    mocks.trackedKeywordListActiveUnitsByNormalizedKeyword.mockResolvedValue([
      {
        id: "tk_de_newer",
        serpKeywordId: 501,
        keyword: "seo guide",
        device: "desktop",
        locationCode: 2276,
        languageCode: "de",
      },
      {
        id: "tk_at_older",
        serpKeywordId: 502,
        keyword: "seo guide",
        device: "desktop",
        locationCode: 2040,
        languageCode: "de",
      },
    ]);
    // Identical fetchedAt timestamp -> first-seen (createdAt DESC: 501) must win!
    mocks.serpOwnPositionListSummariesSince.mockResolvedValue([
      makeSummaryRow(
        501,
        "2026-04-28",
        7,
        "https://example.com/guide",
        "2026-04-28T06:00:00Z",
      ),
      makeSummaryRow(
        502,
        "2026-04-28",
        11,
        "https://example.com/guide",
        "2026-04-28T06:00:00Z",
      ),
    ]);
    mocks.serpOwnPositionListRange.mockResolvedValue([
      makeRangeRow(501, "2026-04-28", 7),
    ]);

    const detail = await getStrikingDistanceQueryDetail(
      USER_ID,
      PROJECT_CUID,
      "seo guide",
      { country: "all" },
      new Date("2026-04-28T12:00:00Z"),
    );

    expect(detail.serpPositions).toEqual({
      desktop: [{ date: "2026-04-28", position: 7 }],
    });
    expect(mocks.serpOwnPositionListRange).toHaveBeenCalledWith(
      [501],
      DOMAIN,
      expect.any(String),
      "2026-04-28",
      PROJECT_ID,
    );
  });

  it("getPageFacts uses listTrackedKeywordBasicPositions (activeOnly) and skips groups, competitors, top-100 JSONB, volumes, locations, and duplicate page reads", async () => {
    mocks.pageListByProjectId.mockResolvedValue([
      {
        id: 1,
        cuid: "page_guide",
        url: "https://example.com/guide",
        title: "Guide",
        canonicalUrl: null,
      },
    ]);
    mocks.trackedKeywordListOrdered.mockResolvedValue([
      makeTrackedKeyword({
        id: 1,
        cuid: "tk_active",
        serpKeywordId: 601,
        keyword: "seo guide",
        active: true,
      }),
      makeTrackedKeyword({
        id: 2,
        cuid: "tk_paused",
        serpKeywordId: 602,
        keyword: "paused guide",
        active: false,
      }),
      makeTrackedKeyword({
        id: 3,
        cuid: "tk_other",
        serpKeywordId: 603,
        keyword: "other topic",
        active: true,
      }),
    ]);
    mocks.serpOwnPositionListSummariesSince.mockResolvedValue([
      makeSummaryRow(601, "2026-04-28", 4, "https://example.com/guide/"),
      makeSummaryRow(601, "2026-04-27", 9, "https://example.com/guide/"),
      makeSummaryRow(603, "2026-04-28", 2, "https://example.com/other"),
    ]);

    const facts = await getPageFacts(
      USER_ID,
      PROJECT_CUID,
      "https://example.com/guide",
    );

    expect(facts.keywords).toEqual([
      {
        id: "tk_active",
        keyword: "seo guide",
        position: 4,
        change: 5,
      },
    ]);

    // Paused unit 602 was excluded before querying rankings
    expect(mocks.serpOwnPositionListSummariesSince).toHaveBeenCalledWith(
      [601, 603],
      DOMAIN,
      "2026-01-28",
      PROJECT_ID,
    );
    // Only 1 pageRepo read (no duplicate from buildTrackedKeywordDtos), and 0 unused SERP reads
    expect(mocks.pageListByProjectId).toHaveBeenCalledTimes(1);
    expect(mocks.trackedKeywordGroupListByProject).not.toHaveBeenCalled();
    expect(mocks.trackedKeywordGroupListRules).not.toHaveBeenCalled();
    expect(mocks.trackedCompetitorListByProject).not.toHaveBeenCalled();
    expect(mocks.serpKeywordFindByIds).not.toHaveBeenCalled();
    expect(mocks.serpKeywordFindVolumes).not.toHaveBeenCalled();
    expect(mocks.serpRankingListItemsByUnitDates).not.toHaveBeenCalled();
    expect(mocks.dataforseoLocationListByCodes).not.toHaveBeenCalled();
  });
});
