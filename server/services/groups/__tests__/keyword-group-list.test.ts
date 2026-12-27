import { beforeEach, describe, expect, it, vi } from "vitest";
import { listKeywordGroups } from "#server/services/groups/keyword-group-list";
import type { ProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import { KEYWORD_GROUP_MATCH_CAP } from "~~/shared/utils/keyword-group-match";

const {
  listGroupsByProjectMock,
  listRulesByGroupIdsMock,
  listQueryCandidatesByProjectMock,
  listProjectGscPropertyIdsMock,
  queryMetricsByQueriesMock,
  queryPagePairsByQueriesMock,
  activeQueryRowsByQueriesMock,
} = vi.hoisted(() => ({
  listGroupsByProjectMock: vi.fn(),
  listRulesByGroupIdsMock: vi.fn(),
  listQueryCandidatesByProjectMock: vi.fn(),
  listProjectGscPropertyIdsMock: vi.fn(),
  queryMetricsByQueriesMock: vi.fn(),
  queryPagePairsByQueriesMock: vi.fn(),
  activeQueryRowsByQueriesMock: vi.fn(),
}));

vi.mock("#server/repositories/keyword-group.repo", () => ({
  listGroupsByProject: listGroupsByProjectMock,
  listRulesByGroupIds: listRulesByGroupIdsMock,
  listQueryCandidatesByProject: listQueryCandidatesByProjectMock,
  listProjectGscPropertyIds: listProjectGscPropertyIdsMock,
  queryMetricsByQueries: queryMetricsByQueriesMock,
  queryPagePairsByQueries: queryPagePairsByQueriesMock,
  activeQueryRowsByQueries: activeQueryRowsByQueriesMock,
}));

const filters: ProjectPerformanceRequestFilters = {
  country: "all",
  startDate: "2026-06-01",
  endDate: "2026-06-28",
  compare: "previous",
};

function metricRow(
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

describe("listKeywordGroups", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listGroupsByProjectMock.mockResolvedValue([
      { id: 1, cuid: "grp-brand", name: "Brand" },
      { id: 2, cuid: "grp-blog", name: "Blog" },
    ]);
    listRulesByGroupIdsMock.mockResolvedValue([
      {
        id: 11,
        cuid: "r-1",
        groupId: 1,
        mode: "contains",
        term: "rankheld",
        normalizedTerm: "rankheld",
      },
      {
        id: 12,
        cuid: "r-2",
        groupId: 2,
        mode: "expr",
        term: JSON.stringify({
          kind: "group",
          operator: "and",
          rules: [
            { kind: "rule", mode: "contains", term: "seo" },
            { kind: "rule", mode: "contains", term: "guide" },
          ],
        }),
        normalizedTerm: "",
      },
    ]);
    listQueryCandidatesByProjectMock.mockResolvedValue([
      {
        cuid: "q-1",
        query: "rankheld seo",
        normalizedQuery: "rankheld seo",
      },
      {
        cuid: "q-2",
        query: "rankheld pricing",
        normalizedQuery: "rankheld pricing",
      },
      {
        cuid: "q-3",
        query: "seo guide 2026",
        normalizedQuery: "seo guide 2026",
      },
    ]);
    listProjectGscPropertyIdsMock.mockResolvedValue([101]);

    queryMetricsByQueriesMock.mockImplementation(
      async (_props, _country, startDate) => {
        if (startDate === filters.startDate) {
          return [
            metricRow("rankheld seo", 40, 400, 3, 2, 4),
            metricRow("rankheld pricing", 10, 100, 5, 5, 5),
            metricRow("seo guide 2026", 15, 300, 8, 7, 9),
          ];
        }
        // Previous window: "rankheld pricing" had 0 impressions (inactive),
        // "rankheld seo" had impressions (active), "seo guide 2026" had impressions.
        return [
          metricRow("rankheld seo", 25, 250, 4),
          metricRow("rankheld pricing", 0, 0, 0),
          metricRow("seo guide 2026", 20, 400, 9),
        ];
      },
    );

    queryPagePairsByQueriesMock.mockResolvedValue([
      { query: "rankheld seo", pageUrl: "https://example.com/" },
      { query: "rankheld seo", pageUrl: "https://example.com/seo" },
      { query: "rankheld pricing", pageUrl: "https://example.com/pricing" },
      { query: "seo guide 2026", pageUrl: "https://example.com/guide" },
    ]);
  });

  it("derives previousActiveQueries from previousMetricsByQuery with 3 GSC scans and 0 activeQueryRowsByQueries calls", async () => {
    const result = await listKeywordGroups(42, filters);

    // Query count assertions: 4 -> 3 GSC hypertable scans
    expect(activeQueryRowsByQueriesMock).toHaveBeenCalledTimes(0);
    expect(queryMetricsByQueriesMock).toHaveBeenCalledTimes(2);
    expect(queryPagePairsByQueriesMock).toHaveBeenCalledTimes(1);

    expect(result.groups).toHaveLength(2);
    // Sorted by clicks DESC: Brand (50) before Blog (15)
    expect(result.groups[0]).toMatchObject({
      id: "grp-brand",
      name: "Brand",
      ruleCount: 1,
      matchedQueryCount: 2,
      capped: false,
      clicks: 50,
      impressions: 500,
      ctr: 10,
      position: 3.4,
      change: 1.6,
      pageCount: 3,
      // Current active: 2 ("rankheld seo", "rankheld pricing")
      // Previous active: 1 ("rankheld seo"; "rankheld pricing" had 0 impressions)
      activeKeywordDelta: 1,
      deltaClicks: 25,
      deltaImpressions: 250,
    });
    expect(result.groups[0]!.rules).toEqual([
      { id: "r-1", mode: "contains", term: "rankheld", not: undefined },
    ]);
    expect(result.groups[0]!.ruleTree).toEqual([
      { id: "grp-brand-0", mode: "contains", term: "rankheld", not: undefined },
    ]);

    expect(result.groups[1]).toMatchObject({
      id: "grp-blog",
      name: "Blog",
      ruleCount: 2,
      matchedQueryCount: 1,
      capped: false,
      clicks: 15,
      impressions: 300,
      ctr: 5,
      position: 8,
      change: 2,
      pageCount: 1,
      activeKeywordDelta: 0,
      deltaClicks: -5,
      deltaImpressions: -100,
    });
    expect(result.groups[1]!.ruleTree).toEqual([
      {
        id: "grp-blog-0",
        kind: "group",
        operator: "and",
        not: false,
        rules: [
          {
            id: "grp-blog-0-0",
            mode: "contains",
            term: "seo",
            not: false,
          },
          {
            id: "grp-blog-0-1",
            mode: "contains",
            term: "guide",
            not: false,
          },
        ],
      },
    ]);
  });

  it("caps concurrent GSC hypertable scans at <= 2", async () => {
    let active = 0;
    let peak = 0;

    const track = async <T>(value: T): Promise<T> => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 15));
      active -= 1;
      return value;
    };

    queryMetricsByQueriesMock.mockImplementation(() =>
      track([metricRow("rankheld seo", 10, 100, 3)]),
    );
    queryPagePairsByQueriesMock.mockImplementation(() =>
      track([{ query: "rankheld seo", pageUrl: "https://example.com/" }]),
    );

    await listKeywordGroups(42, filters);

    expect(peak).toBeLessThanOrEqual(2);
    expect(peak).toBe(2);
    expect(activeQueryRowsByQueriesMock).toHaveBeenCalledTimes(0);
  });

  it("reuses preloaded groups and candidates without re-querying repositories", async () => {
    const preloadedGroups = [
      {
        id: 1,
        cuid: "grp-brand",
        name: "Brand",
        rules: [
          {
            id: 11,
            cuid: "r-1",
            groupId: 1,
            mode: "contains",
            term: "rankheld",
            normalizedTerm: "rankheld",
            createdAt: new Date(),
          },
        ],
      },
    ];
    const preloadedCandidates = [
      {
        cuid: "q-1",
        query: "rankheld seo",
        normalizedQuery: "rankheld seo",
      },
    ];

    const result = await listKeywordGroups(42, filters, undefined, {
      groups: preloadedGroups,
      candidates: preloadedCandidates,
    });

    expect(listGroupsByProjectMock).toHaveBeenCalledTimes(0);
    expect(listRulesByGroupIdsMock).toHaveBeenCalledTimes(0);
    expect(listQueryCandidatesByProjectMock).toHaveBeenCalledTimes(0);
    expect(listProjectGscPropertyIdsMock).toHaveBeenCalledTimes(1);
    expect(result.groups).toHaveLength(1);
    expect(result.groups[0]!.clicks).toBe(40);
  });

  it("preserves capped flag when candidate matches exceed KEYWORD_GROUP_MATCH_CAP", async () => {
    const manyCandidates = Array.from(
      { length: KEYWORD_GROUP_MATCH_CAP + 1 },
      (_, i) => ({
        cuid: `q-${i}`,
        query: `rankheld term ${i}`,
        normalizedQuery: `rankheld term ${i}`,
      }),
    );
    listGroupsByProjectMock.mockResolvedValue([
      { id: 1, cuid: "grp-brand", name: "Brand" },
    ]);
    listRulesByGroupIdsMock.mockResolvedValue([
      {
        id: 11,
        cuid: "r-1",
        groupId: 1,
        mode: "contains",
        term: "rankheld",
        normalizedTerm: "rankheld",
      },
    ]);
    listQueryCandidatesByProjectMock.mockResolvedValue(manyCandidates);
    queryMetricsByQueriesMock.mockResolvedValue([]);
    queryPagePairsByQueriesMock.mockResolvedValue([]);

    const result = await listKeywordGroups(42, filters);
    expect(result.groups[0]!.capped).toBe(true);
    expect(result.groups[0]!.matchedQueryCount).toBe(KEYWORD_GROUP_MATCH_CAP);
  });
});
