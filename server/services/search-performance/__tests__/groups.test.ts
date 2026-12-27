import { beforeEach, describe, expect, it, vi } from "vitest";
import { ServiceError } from "#server/services/errors";
import { collectBingQuerySums } from "#server/services/bing/read";
import {
  getSearchPerformanceGroupDetail,
  getSearchPerformanceGroups,
} from "#server/services/search-performance/groups";
import type { ProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import { KEYWORD_GROUP_MATCH_CAP } from "~~/shared/utils/keyword-group-match";

const {
  requireProjectAccessMock,
  listGroupsByProjectMock,
  findGroupByProjectAndCuidMock,
  listRulesByGroupIdsMock,
  listRulesByGroupIdMock,
  listQueryCandidatesByProjectMock,
  listProjectGscPropertyIdsMock,
  queryMetricsByQueriesMock,
  queryPagePairsByQueriesMock,
  activeQueryRowsByQueriesMock,
  trendRowsByQueriesMock,
  pageRowsByQueriesMock,
  historicalPageRowsByQueriesMock,
  listPagesByProjectIdMock,
  findBingSiteByProjectIdWithConnectionMock,
  bingListPeriodsMock,
  bingCoverageMock,
  bingListAggregatedMock,
} = vi.hoisted(() => ({
  requireProjectAccessMock: vi.fn(),
  listGroupsByProjectMock: vi.fn(),
  findGroupByProjectAndCuidMock: vi.fn(),
  listRulesByGroupIdsMock: vi.fn(),
  listRulesByGroupIdMock: vi.fn(),
  listQueryCandidatesByProjectMock: vi.fn(),
  listProjectGscPropertyIdsMock: vi.fn(),
  queryMetricsByQueriesMock: vi.fn(),
  queryPagePairsByQueriesMock: vi.fn(),
  activeQueryRowsByQueriesMock: vi.fn(),
  trendRowsByQueriesMock: vi.fn(),
  pageRowsByQueriesMock: vi.fn(),
  historicalPageRowsByQueriesMock: vi.fn(),
  listPagesByProjectIdMock: vi.fn(),
  findBingSiteByProjectIdWithConnectionMock: vi.fn(),
  bingListPeriodsMock: vi.fn(),
  bingCoverageMock: vi.fn(),
  bingListAggregatedMock: vi.fn(),
}));

vi.mock("#server/db", () => ({ db: {} }));

vi.mock("#server/services/projects/access", () => ({
  requireProjectAccess: requireProjectAccessMock,
}));

vi.mock("#server/repositories/keyword-group.repo", () => ({
  listGroupsByProject: listGroupsByProjectMock,
  findGroupByProjectAndCuid: findGroupByProjectAndCuidMock,
  listRulesByGroupIds: listRulesByGroupIdsMock,
  listRulesByGroupId: listRulesByGroupIdMock,
  listQueryCandidatesByProject: listQueryCandidatesByProjectMock,
  listProjectGscPropertyIds: listProjectGscPropertyIdsMock,
  queryMetricsByQueries: queryMetricsByQueriesMock,
  queryPagePairsByQueries: queryPagePairsByQueriesMock,
  activeQueryRowsByQueries: activeQueryRowsByQueriesMock,
  trendRowsByQueries: trendRowsByQueriesMock,
  pageRowsByQueries: pageRowsByQueriesMock,
  historicalPageRowsByQueries: historicalPageRowsByQueriesMock,
}));

vi.mock("#server/repositories/page.repo", () => ({
  listByProjectId: listPagesByProjectIdMock,
}));

vi.mock("#server/repositories/bing-site.repo", () => ({
  findByProjectIdWithConnection: findBingSiteByProjectIdWithConnectionMock,
}));

vi.mock("#server/repositories/bing-query-weekly.repo", () => ({
  listPeriods: bingListPeriodsMock,
  coverage: bingCoverageMock,
  listAggregated: bingListAggregatedMock,
}));

// Whole weeks inside 2026-06-01..2026-06-28 (Mon..Sun): 4 weeks.
// Comparison window (28d): 2026-05-04..2026-05-31.
const filters: ProjectPerformanceRequestFilters = {
  country: "all",
  startDate: "2026-06-01",
  endDate: "2026-06-28",
  compare: "previous",
};

const NOW_FROM = "2026-06-01";
const PREV_FROM = "2026-05-04";
const TREND_LAST = "2026-06-22";
const TREND_BEFORE = "2026-06-15";

function gscMetricRow(
  query: string,
  clicks: number,
  impressions: number,
  position: number,
  recentPos?: number,
  prevPos?: number,
) {
  const weight = impressions > 0 ? impressions : 1;
  return {
    query,
    clicks,
    impressions,
    positionWeightedTotal: position * weight,
    positionWeight: weight,
    recentWeightedTotal: recentPos !== undefined ? recentPos * weight : 0,
    recentWeight: recentPos !== undefined ? weight : 0,
    previousWeightedTotal: prevPos !== undefined ? prevPos * weight : 0,
    previousWeight: prevPos !== undefined ? weight : 0,
  };
}

function bingRow(
  query: string,
  clicks: number,
  impressions: number,
  impressionPosition: number,
) {
  return {
    query,
    clicks,
    impressions,
    impressionPosition,
    clickPosition: impressionPosition,
    firstPeriod: NOW_FROM,
    lastPeriod: TREND_LAST,
  };
}

function totalGscHypertableCalls() {
  return (
    queryMetricsByQueriesMock.mock.calls.length +
    queryPagePairsByQueriesMock.mock.calls.length +
    activeQueryRowsByQueriesMock.mock.calls.length +
    trendRowsByQueriesMock.mock.calls.length +
    pageRowsByQueriesMock.mock.calls.length +
    historicalPageRowsByQueriesMock.mock.calls.length
  );
}

function seedFixtures() {
  requireProjectAccessMock.mockResolvedValue({
    id: 42,
    cuid: "proj-1",
    name: "Demo",
  });

  const groupRows = [
    { id: 7, cuid: "grp-brand", name: "Brand" },
    { id: 8, cuid: "grp-other", name: "Other" },
  ];
  const ruleRows = [
    {
      id: 1,
      cuid: "rule-brand",
      groupId: 7,
      mode: "contains",
      term: "rankheld",
      normalizedTerm: "rankheld",
    },
    {
      id: 2,
      cuid: "rule-other",
      groupId: 8,
      mode: "expr",
      term: JSON.stringify({
        kind: "group",
        operator: "or",
        rules: [
          { kind: "rule", mode: "contains", term: "audit" },
          { kind: "rule", mode: "contains", term: "crawler" },
        ],
      }),
      normalizedTerm: "",
    },
  ];

  listGroupsByProjectMock.mockResolvedValue(groupRows);
  findGroupByProjectAndCuidMock.mockImplementation(
    async (_projectId: number, cuid: string) =>
      groupRows.find((g) => g.cuid === cuid),
  );
  listRulesByGroupIdsMock.mockResolvedValue(ruleRows);
  listRulesByGroupIdMock.mockImplementation(async (groupId: number) =>
    ruleRows.filter((r) => r.groupId === groupId),
  );

  listQueryCandidatesByProjectMock.mockResolvedValue([
    {
      cuid: "q-1",
      query: "rankheld seo",
      normalizedQuery: "rankheld seo",
    },
    {
      cuid: "q-2",
      query: "site audit tool",
      normalizedQuery: "site audit tool",
    },
  ]);
  listProjectGscPropertyIdsMock.mockResolvedValue([101]);

  listPagesByProjectIdMock.mockResolvedValue([
    {
      id: 10,
      cuid: "page-1",
      url: "https://example.com/seo",
      canonicalUrl: null,
      statusCode: 200,
    },
  ]);

  // GSC list metrics (current vs comparison)
  queryMetricsByQueriesMock.mockImplementation(
    async (_props, _country, startDate, _endDate, queries: string[]) => {
      const want = new Set(queries);
      if (startDate === filters.startDate) {
        return [
          gscMetricRow("rankheld seo", 100, 1000, 4, 3, 5),
          gscMetricRow("site audit tool", 30, 300, 6, 6, 6),
        ].filter((row) => want.has(row.query));
      }
      return [
        gscMetricRow("rankheld seo", 80, 900, 5),
        gscMetricRow("site audit tool", 20, 200, 7),
      ].filter((row) => want.has(row.query));
    },
  );

  queryPagePairsByQueriesMock.mockResolvedValue([
    { query: "rankheld seo", pageUrl: "https://example.com/seo" },
    { query: "site audit tool", pageUrl: "https://example.com/audit" },
  ]);

  // GSC detail queries (for grp-brand -> "rankheld seo")
  trendRowsByQueriesMock.mockImplementation(
    async (_props, _country, _queries, startDate) => {
      if (startDate === filters.startDate) {
        return [
          { date: "2026-06-10", clicks: 60, impressions: 600, position: 4 },
          { date: "2026-06-20", clicks: 40, impressions: 400, position: 4 },
        ];
      }
      // Comparison totals: 80 clicks, 900 impressions — matches queryMetricsByQueries previous window
      return [
        { date: "2026-05-10", clicks: 50, impressions: 500, position: 5 },
        { date: "2026-05-20", clicks: 30, impressions: 400, position: 5 },
      ];
    },
  );

  pageRowsByQueriesMock.mockImplementation(
    async (_props, _queries, startDate) => {
      if (startDate === filters.startDate) {
        return [
          {
            pageId: 10,
            pageUrl: "https://example.com/seo",
            clicks: 100,
            impressions: 1000,
            position: 4,
          },
        ];
      }
      return [
        {
          pageId: 10,
          pageUrl: "https://example.com/seo",
          clicks: 80,
          impressions: 900,
          position: 5,
        },
      ];
    },
  );

  historicalPageRowsByQueriesMock.mockResolvedValue([
    {
      date: "2026-05-15",
      pageId: 10,
      pageUrl: "https://example.com/seo",
      clicks: 25,
      impressions: 250,
      position: 5,
    },
  ]);

  // Bing fixtures
  findBingSiteByProjectIdWithConnectionMock.mockResolvedValue({
    site: { id: 501, projectId: 42, siteUrl: "https://example.com/" },
    connection: { id: 9, status: "active", tokenExpiresAt: null },
  });
  bingListPeriodsMock.mockResolvedValue([
    "2026-06-01",
    "2026-06-08",
    "2026-06-15",
    "2026-06-22",
  ]);
  bingCoverageMock.mockResolvedValue({
    firstPeriod: "2026-05-04",
    lastPeriod: TREND_LAST,
  });

  bingListAggregatedMock.mockImplementation(
    async (_siteId: number, opts: { from: string; to: string }) => {
      // Current window: shared query + Bing-only query matching Brand
      if (opts.from === NOW_FROM && opts.to === "2026-06-22") {
        const rows = [
          bingRow("rankheld seo", 20, 500, 8),
          bingRow("rankheld bing only", 30, 500, 6),
        ];
        return { rows, total: rows.length };
      }
      // Compare window: includes a Bing-only query ONLY seen in `previous`
      // ("rankheld legacy bing") that is absent from keyword_queries AND `now`!
      if (opts.from === PREV_FROM && opts.to === "2026-05-25") {
        const rows = [
          bingRow("rankheld seo", 10, 200, 9),
          bingRow("rankheld legacy bing", 15, 300, 10),
        ];
        return { rows, total: rows.length };
      }
      // Trend last week
      if (opts.from === TREND_LAST && opts.to === TREND_LAST) {
        const rows = [
          bingRow("rankheld seo", 5, 100, 6),
          bingRow("rankheld bing only", 5, 100, 4),
        ];
        return { rows, total: rows.length };
      }
      // Trend week before
      if (opts.from === TREND_BEFORE && opts.to === TREND_BEFORE) {
        const rows = [
          bingRow("rankheld seo", 5, 100, 8),
          bingRow("rankheld bing only", 5, 100, 8),
        ];
        return { rows, total: rows.length };
      }
      return { rows: [], total: 0 };
    },
  );
}

describe("collectBingQuerySums", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    seedFixtures();
  });

  it("reuses preloadedCandidates without querying keyword_queries while still unioning window Bing-only queries", async () => {
    const preloaded = [
      { cuid: "q-1", query: "rankheld seo", normalizedQuery: "rankheld seo" },
    ];
    const result = await collectBingQuerySums(
      501,
      42,
      { from: PREV_FROM, to: "2026-05-25" },
      50_000,
      preloaded,
    );

    expect(listQueryCandidatesByProjectMock).toHaveBeenCalledTimes(0);
    expect(result.universe.map((c) => c.normalizedQuery)).toEqual([
      "rankheld seo",
      "rankheld legacy bing",
    ]);
    expect(result.sums.get("rankheld legacy bing")?.clicks).toBe(15);
  });

  it("skips loading candidates and building universe when includeUniverse is false", async () => {
    const result = await collectBingQuerySums(
      501,
      42,
      { from: PREV_FROM, to: "2026-05-25" },
      50_000,
      undefined,
      { includeUniverse: false },
    );

    expect(listQueryCandidatesByProjectMock).toHaveBeenCalledTimes(0);
    expect(result.universe).toEqual([]);
    expect(result.sums.get("rankheld legacy bing")?.clicks).toBe(15);
  });
});

describe("getSearchPerformanceGroups", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    seedFixtures();
  });

  it("source=google returns exact Google groups with 3 GSC scans and 0 Bing calls", async () => {
    const result = await getSearchPerformanceGroups(
      "user-1",
      "proj-1",
      filters,
      "google",
    );

    expect(requireProjectAccessMock).toHaveBeenCalledTimes(1);
    expect(listQueryCandidatesByProjectMock).toHaveBeenCalledTimes(1);
    expect(activeQueryRowsByQueriesMock).toHaveBeenCalledTimes(0);
    expect(totalGscHypertableCalls()).toBe(3);
    expect(findBingSiteByProjectIdWithConnectionMock).toHaveBeenCalledTimes(0);

    expect(result.bing).toBeUndefined();
    expect(result.groups.map((g) => g.id)).toEqual(["grp-brand", "grp-other"]);
    expect(result.groups[0]).toMatchObject({
      id: "grp-brand",
      clicks: 100,
      impressions: 1000,
      deltaClicks: 20,
      deltaImpressions: 100,
      pageCount: 1,
    });
  });

  it("source=all scans keyword_queries once (5 -> 1), preserves per-window Bing-only queries in previous, and combines identically", async () => {
    const result = await getSearchPerformanceGroups(
      "user-1",
      "proj-1",
      filters,
      "all",
    );

    // Query counts
    expect(requireProjectAccessMock).toHaveBeenCalledTimes(1);
    expect(listGroupsByProjectMock).toHaveBeenCalledTimes(1);
    expect(listQueryCandidatesByProjectMock).toHaveBeenCalledTimes(1);
    expect(activeQueryRowsByQueriesMock).toHaveBeenCalledTimes(0);
    expect(totalGscHypertableCalls()).toBe(3);

    expect(result.bing).toMatchObject({
      connected: true,
      reauthRequired: false,
      excludedReason: null,
    });
    const brand = result.groups.find((g) => g.id === "grp-brand")!;
    // Google: clicks 100 (prev 80, delta +20), imp 1000 (prev 900, delta +100), pos 4, change +2
    // Bing now: "rankheld seo" (20/500 pos 8) + "rankheld bing only" (30/500 pos 6) = 50 clicks, 1000 imp, pos 7, totalMembers 2
    // Bing prev: "rankheld seo" (10/200) + "rankheld legacy bing" (15/300, Bing-only in previous!) = 25 clicks, 500 imp
    // Bing trend: last = (6*100+4*100)/200 = 5, before = (8*100+8*100)/200 = 8 -> trend = +3
    // Combined:
    //   clicks = 150, prevClicks = 80 + 25 = 105 -> deltaClicks = 45
    //   impressions = 2000, prevImpressions = 900 + 500 = 1400 -> deltaImpressions = 600
    //   position = (4*1000 + 7*1000)/2000 = 5.5
    //   change = (2*1000 + 3*1000)/2000 = 2.5
    //   matchedQueryCount = max(1, 2) = 2
    expect(brand).toMatchObject({
      id: "grp-brand",
      name: "Brand",
      ruleCount: 1,
      matchedQueryCount: 2,
      capped: false,
      clicks: 150,
      impressions: 2000,
      ctr: 7.5,
      position: 5.5,
      change: 2.5,
      deltaClicks: 45,
      deltaImpressions: 600,
      pageCount: 1,
      activeKeywordDelta: 0,
    });
    expect(brand.rules).toEqual([
      { id: "rule-brand", mode: "contains", term: "rankheld", not: undefined },
    ]);
    expect(brand.ruleTree).toEqual([
      {
        id: "grp-brand-0",
        mode: "contains",
        term: "rankheld",
        not: undefined,
      },
    ]);
  });

  it("source=bing issues 0 GSC hypertable scans (4 -> 0), 1 keyword_queries scan (5 -> 1), preserves capped/rules/ruleTree and previous Bing-only queries", async () => {
    // Make grp-brand capped (> KEYWORD_GROUP_MATCH_CAP matching candidates)
    const manyBrandCandidates = Array.from(
      { length: KEYWORD_GROUP_MATCH_CAP + 1 },
      (_, i) => ({
        cuid: `qb-${i}`,
        query: i === 0 ? "rankheld seo" : `rankheld extra ${i}`,
        normalizedQuery: i === 0 ? "rankheld seo" : `rankheld extra ${i}`,
      }),
    );
    listQueryCandidatesByProjectMock.mockResolvedValue([
      ...manyBrandCandidates,
      {
        cuid: "q-2",
        query: "site audit tool",
        normalizedQuery: "site audit tool",
      },
    ]);

    const result = await getSearchPerformanceGroups(
      "user-1",
      "proj-1",
      filters,
      "bing",
    );

    // Query counts: 0 GSC scans, 0 property lookups, 1 keyword_queries scan, 1 access check
    expect(totalGscHypertableCalls()).toBe(0);
    expect(listProjectGscPropertyIdsMock).toHaveBeenCalledTimes(0);
    expect(listQueryCandidatesByProjectMock).toHaveBeenCalledTimes(1);
    expect(listGroupsByProjectMock).toHaveBeenCalledTimes(1);
    expect(requireProjectAccessMock).toHaveBeenCalledTimes(1);

    const brand = result.groups.find((g) => g.id === "grp-brand")!;
    // Bing now: 50 clicks, 1000 imp, pos 7; Bing prev (with Bing-only "rankheld legacy bing"): 25 clicks, 500 imp
    // Note: "rankheld bing only" is beyond the 2000-query cap when 2001 project candidates already match,
    // which matches the exact prior matchGroupQueries(group, universe) behavior!
    expect(brand).toMatchObject({
      id: "grp-brand",
      name: "Brand",
      ruleCount: 1,
      capped: true,
      pageCount: 0,
      activeKeywordDelta: 0,
    });
    expect(brand.rules).toEqual([
      { id: "rule-brand", mode: "contains", term: "rankheld", not: undefined },
    ]);
    expect(brand.ruleTree).toEqual([
      {
        id: "grp-brand-0",
        mode: "contains",
        term: "rankheld",
        not: undefined,
      },
    ]);

    const other = result.groups.find((g) => g.id === "grp-other")!;
    expect(other).toMatchObject({
      id: "grp-other",
      name: "Other",
      ruleCount: 2,
      capped: false,
      clicks: 0,
      impressions: 0,
      pageCount: 0,
      activeKeywordDelta: 0,
    });
    expect(other.ruleTree).toHaveLength(1);
  });

  it("source=bing with Bing-only previous query computes exact Bing deltas with 0 GSC scans", async () => {
    const result = await getSearchPerformanceGroups(
      "user-1",
      "proj-1",
      filters,
      "bing",
    );

    expect(totalGscHypertableCalls()).toBe(0);
    expect(listQueryCandidatesByProjectMock).toHaveBeenCalledTimes(1);

    const brand = result.groups.find((g) => g.id === "grp-brand")!;
    // Bing now: 50 clicks, 1000 imp, pos 7, trend +3, totalMembers 2
    // Bing prev: "rankheld seo" (10/200) + "rankheld legacy bing" (15/300) = 25 clicks, 500 imp
    expect(brand).toMatchObject({
      id: "grp-brand",
      matchedQueryCount: 2,
      capped: false,
      clicks: 50,
      impressions: 1000,
      ctr: 5,
      position: 7,
      change: 3,
      deltaClicks: 25,
      deltaImpressions: 500,
      pageCount: 0,
      activeKeywordDelta: 0,
    });
  });

  it("source=bing when Bing is disconnected still preserves capped/rules/ruleTree with 0 GSC scans", async () => {
    findBingSiteByProjectIdWithConnectionMock.mockResolvedValue(null);

    const result = await getSearchPerformanceGroups(
      "user-1",
      "proj-1",
      filters,
      "bing",
    );

    expect(totalGscHypertableCalls()).toBe(0);
    expect(listQueryCandidatesByProjectMock).toHaveBeenCalledTimes(1);
    expect(result.bing).toEqual({
      connected: false,
      reauthRequired: false,
      excludedReason: null,
      weeks: null,
    });
    expect(result.groups).toHaveLength(2);
    expect(result.groups[0]).toMatchObject({
      id: "grp-brand",
      clicks: 0,
      impressions: 0,
      capped: false,
      pageCount: 0,
      activeKeywordDelta: 0,
    });
  });

  it("returns empty groups without scanning keyword_queries or GSC when project has no groups", async () => {
    listGroupsByProjectMock.mockResolvedValue([]);

    const result = await getSearchPerformanceGroups(
      "user-1",
      "proj-1",
      filters,
      "bing",
    );

    expect(result.groups).toEqual([]);
    expect(result.bing?.connected).toBe(true);
    expect(listQueryCandidatesByProjectMock).toHaveBeenCalledTimes(0);
    expect(totalGscHypertableCalls()).toBe(0);
  });
});

describe("getSearchPerformanceGroupDetail", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    seedFixtures();
  });

  it("source=google delegates to getKeywordGroupDetail with 6 GSC scans and 0 Bing calls", async () => {
    const result = await getSearchPerformanceGroupDetail(
      "user-1",
      "proj-1",
      "grp-brand",
      filters,
      "google",
    );

    expect(requireProjectAccessMock).toHaveBeenCalledTimes(1);
    expect(findGroupByProjectAndCuidMock).toHaveBeenCalledTimes(1);
    expect(listGroupsByProjectMock).toHaveBeenCalledTimes(0);
    expect(listQueryCandidatesByProjectMock).toHaveBeenCalledTimes(1);
    expect(totalGscHypertableCalls()).toBe(6);
    expect(listPagesByProjectIdMock).toHaveBeenCalledTimes(1);
    expect(findBingSiteByProjectIdWithConnectionMock).toHaveBeenCalledTimes(0);

    expect(result.bing).toBeUndefined();
    expect(result.group).toMatchObject({
      id: "grp-brand",
      clicks: 100,
      impressions: 1000,
      position: 4,
      change: 2,
    });
    expect(result.members).toHaveLength(1);
  });

  it("source=all eliminates listKeywordGroups: 1 keyword_queries (6 -> 1), <=6 GSC scans (10 -> 6), 1 requireProjectAccess (3 -> 1), exact deltas", async () => {
    const result = await getSearchPerformanceGroupDetail(
      "user-1",
      "proj-1",
      "grp-brand",
      filters,
      "all",
    );

    // Concrete before/after query count assertions
    expect(requireProjectAccessMock).toHaveBeenCalledTimes(1); // 3 -> 1
    expect(findGroupByProjectAndCuidMock).toHaveBeenCalledTimes(1); // 2 -> 1
    expect(listGroupsByProjectMock).toHaveBeenCalledTimes(0); // 1 -> 0 (no full-project listKeywordGroups!)
    expect(listQueryCandidatesByProjectMock).toHaveBeenCalledTimes(1); // 6 -> 1
    expect(listProjectGscPropertyIdsMock).toHaveBeenCalledTimes(1); // 2 -> 1
    expect(listPagesByProjectIdMock).toHaveBeenCalledTimes(1);
    expect(queryPagePairsByQueriesMock).toHaveBeenCalledTimes(0);
    expect(activeQueryRowsByQueriesMock).toHaveBeenCalledTimes(0);
    expect(totalGscHypertableCalls()).toBeLessThanOrEqual(6);
    expect(totalGscHypertableCalls()).toBe(6); // 10 -> 6

    // Exact combined group figures:
    // Google: clicks 100 (comp 80 -> delta +20), imp 1000 (comp 900 -> delta +100), pos 4, change +2
    // Bing now (matched on now.universe = ["rankheld seo", "rankheld bing only"]):
    //   clicks 50, imp 1000, pos 7, totalMembers 2
    // Bing prev (matched on same `matched` from now.universe -> only "rankheld seo" has a sum):
    //   clicks 10, imp 200, pos 9
    // Bing trend: last = 5, before = 8 -> +3
    // Combined group:
    //   clicks = 150, prevClicks = 80 + 10 = 90 -> deltaClicks = 60, clicks% = +66.7%
    //   impressions = 2000, prevImpressions = 900 + 200 = 1100 -> deltaImpressions = 900, imp% = +81.8%
    //   ctr = 7.5, prevCtr = round(90/1100*100, 2) = 8.18 -> ctr delta = -0.68
    //   pos = 5.5, prevPos = (5*900 + 9*200)/1100 = 6300/1100 = 5.727... -> pos delta = round(5.5 - 5.727, 1) = -0.2
    expect(result.group).toMatchObject({
      id: "grp-brand",
      name: "Brand",
      ruleCount: 1,
      matchedQueryCount: 2,
      capped: false,
      clicks: 150,
      impressions: 2000,
      ctr: 7.5,
      position: 5.5,
      change: 2.5,
      deltaClicks: 60,
      deltaImpressions: 900,
    });
    expect(result.deltas).toEqual({
      clicks: 66.7,
      impressions: 81.8,
      ctr: -0.68,
      position: -0.2,
    });
    expect(result.members).toEqual([
      {
        id: "q-1",
        query: "rankheld seo",
        clicks: 120,
        impressions: 1500,
        ctr: 8,
        position: 5.33,
        change: 2,
      },
      {
        id: "rankheld bing only",
        query: "rankheld bing only",
        clicks: 30,
        impressions: 500,
        ctr: 6,
        position: 6,
        change: 4,
        bingOnly: true,
      },
    ]);
    expect(result.trend).toHaveLength(2);
    expect(result.pages).toHaveLength(1);
    expect(result.bing?.connected).toBe(true);
  });

  it("source=bing issues 0 GSC scans (10 -> 0), 0 pages scans (1 -> 0), 1 keyword_queries scan (6 -> 1), 1 requireProjectAccess (3 -> 1), and preserves capped/rules/ruleTree", async () => {
    const manyBrandCandidates = Array.from(
      { length: KEYWORD_GROUP_MATCH_CAP + 1 },
      (_, i) => ({
        cuid: `qb-${i}`,
        query: i === 0 ? "rankheld seo" : `rankheld extra ${i}`,
        normalizedQuery: i === 0 ? "rankheld seo" : `rankheld extra ${i}`,
      }),
    );
    listQueryCandidatesByProjectMock.mockResolvedValue(manyBrandCandidates);

    const result = await getSearchPerformanceGroupDetail(
      "user-1",
      "proj-1",
      "grp-brand",
      filters,
      "bing",
    );

    // Query counts
    expect(requireProjectAccessMock).toHaveBeenCalledTimes(1); // 3 -> 1
    expect(findGroupByProjectAndCuidMock).toHaveBeenCalledTimes(1); // 2 -> 1
    expect(listGroupsByProjectMock).toHaveBeenCalledTimes(0); // 1 -> 0
    expect(listQueryCandidatesByProjectMock).toHaveBeenCalledTimes(1); // 6 -> 1
    expect(listProjectGscPropertyIdsMock).toHaveBeenCalledTimes(0); // 2 -> 0
    expect(listPagesByProjectIdMock).toHaveBeenCalledTimes(0); // 1 -> 0
    expect(totalGscHypertableCalls()).toBe(0); // 10 -> 0

    expect(result.capped).toBe(true);
    expect(result.group).toMatchObject({
      id: "grp-brand",
      name: "Brand",
      ruleCount: 1,
      capped: true,
      clicks: 20,
      impressions: 500,
      ctr: 4,
      position: 8,
      change: 2,
      deltaClicks: 10,
      deltaImpressions: 300,
      pageCount: 0,
      activeKeywordDelta: 0,
    });
    expect(result.group!.rules).toEqual([
      { id: "rule-brand", mode: "contains", term: "rankheld", not: undefined },
    ]);
    expect(result.group!.ruleTree).toEqual([
      {
        id: "grp-brand-0",
        mode: "contains",
        term: "rankheld",
        not: undefined,
      },
    ]);
    expect(result.trend).toEqual([]);
    expect(result.pages).toEqual([]);
    expect(result.bestPage).toBeNull();
    expect(result.lastDate).toBeNull();
    expect(result.deltas).toEqual({
      clicks: 100,
      impressions: 150,
      ctr: -1,
      position: -1,
    });
    expect(result.bing?.connected).toBe(true);
  });

  it("source=bing when Bing is disconnected returns empty detail preserving capped/rules/ruleTree with 0 GSC and 0 pages scans", async () => {
    findBingSiteByProjectIdWithConnectionMock.mockResolvedValue(null);

    const result = await getSearchPerformanceGroupDetail(
      "user-1",
      "proj-1",
      "grp-brand",
      filters,
      "bing",
    );

    expect(requireProjectAccessMock).toHaveBeenCalledTimes(1);
    expect(listQueryCandidatesByProjectMock).toHaveBeenCalledTimes(1);
    expect(totalGscHypertableCalls()).toBe(0);
    expect(listPagesByProjectIdMock).toHaveBeenCalledTimes(0);
    expect(result.group).toMatchObject({
      id: "grp-brand",
      name: "Brand",
      ruleCount: 1,
      capped: false,
      clicks: 0,
      impressions: 0,
      pageCount: 0,
      activeKeywordDelta: 0,
    });
    expect(result.members).toEqual([]);
    expect(result.bing?.connected).toBe(false);
  });

  it("source=all when Bing is disconnected returns Google detail + bing meta without calling listKeywordGroups", async () => {
    findBingSiteByProjectIdWithConnectionMock.mockResolvedValue(null);

    const result = await getSearchPerformanceGroupDetail(
      "user-1",
      "proj-1",
      "grp-brand",
      filters,
      "all",
    );

    expect(requireProjectAccessMock).toHaveBeenCalledTimes(1);
    expect(listGroupsByProjectMock).toHaveBeenCalledTimes(0);
    expect(listQueryCandidatesByProjectMock).toHaveBeenCalledTimes(1);
    expect(totalGscHypertableCalls()).toBe(6);
    expect(result.group).toMatchObject({
      id: "grp-brand",
      clicks: 100,
      impressions: 1000,
    });
    expect(result.bing?.connected).toBe(false);
  });

  it.each(["google", "bing", "all"] as const)(
    "throws 404 when group is missing (source=%s)",
    async (source) => {
      await expect(
        getSearchPerformanceGroupDetail(
          "user-1",
          "proj-1",
          "grp-missing",
          filters,
          source,
        ),
      ).rejects.toMatchObject({
        statusCode: 404,
        message: "Keyword group not found",
      });
      await expect(
        getSearchPerformanceGroupDetail(
          "user-1",
          "proj-1",
          "grp-missing",
          filters,
          source,
        ),
      ).rejects.toBeInstanceOf(ServiceError);

      expect(totalGscHypertableCalls()).toBe(0);
      expect(listQueryCandidatesByProjectMock).toHaveBeenCalledTimes(0);
      expect(listPagesByProjectIdMock).toHaveBeenCalledTimes(0);
    },
  );
});
