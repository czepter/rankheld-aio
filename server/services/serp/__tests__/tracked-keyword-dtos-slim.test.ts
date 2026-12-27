import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  RankingSummaryRow,
  WithOwn,
} from "#server/repositories/serp-own-position.repo";
import type { TrackedKeywordRow } from "#server/repositories/tracked-keyword.repo";
import { avgPosition } from "~~/shared/utils/serp-position";

const PROJECT_ID = 77;
const PROJECT_CUID = "proj_serp_slim";
const USER_ID = "user_1";
const DOMAIN = "example.com";

const mocks = vi.hoisted(() => ({
  requireProjectAccess: vi.fn(),
  trackedKeywordListByProject: vi.fn(),
  trackedKeywordListOrdered: vi.fn(),
  trackedKeywordGroupListByProject: vi.fn(),
  trackedKeywordGroupListRules: vi.fn(),
  trackedKeywordGroupFindByProjectAndCuid: vi.fn(),
  trackedCompetitorListByProject: vi.fn(),
  pageListByProjectId: vi.fn(),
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

vi.mock("#server/repositories/tracked-keyword.repo", () => ({
  listByProject: mocks.trackedKeywordListByProject,
  listByProjectOrderedByCreatedAtDesc: mocks.trackedKeywordListOrdered,
}));

vi.mock("#server/repositories/tracked-keyword-group.repo", () => ({
  listByProject: mocks.trackedKeywordGroupListByProject,
  listRulesByGroupIds: mocks.trackedKeywordGroupListRules,
  findByProjectAndCuid: mocks.trackedKeywordGroupFindByProjectAndCuid,
}));

vi.mock("#server/repositories/tracked-competitor.repo", () => ({
  listByProject: mocks.trackedCompetitorListByProject,
}));

vi.mock("#server/repositories/page.repo", () => ({
  listByProjectId: mocks.pageListByProjectId,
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

const { buildTrackedKeywordDtos, listTrackedKeywordDtos, pickLatestTwo } =
  await import("../list");
const { listTrackedKeywordGroupDtos } = await import("../groups");
const { getTrackedKeywordGroupDetail } = await import("../group-detail");
const { resolveTrackedKeywordGroup } = await import("../group-resolve");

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

function makeFixture() {
  // Ordered newest first (createdAt DESC), with the project's earliest keyword
  // living OUTSIDE group B so we can assert `addedOn` still uses project-wide
  // `firstTrackedDay` ("2026-01-01").
  const trackedKeywords: TrackedKeywordRow[] = [
    // Belongs to group B via manual pin; created AFTER firstTrackedDay => addedOn = "2026-04-15"
    makeTrackedKeyword({
      id: 1,
      cuid: "tk_group_b_pinned",
      serpKeywordId: 101,
      keyword: "seo audit tool",
      groupId: 20,
      createdAt: new Date("2026-04-15T10:00:00Z"),
    }),
    // Matches BOTH group A's rule ("seo") and group B's rule ("seo guide").
    // Because group A precedes group B, cross-group rule priority assigns it to group A!
    makeTrackedKeyword({
      id: 2,
      cuid: "tk_group_a_rule_priority",
      serpKeywordId: 102,
      keyword: "seo guide",
      groupId: null,
      createdAt: new Date("2026-04-10T10:00:00Z"),
    }),
    // Belongs to group B via rule ("local"); created AFTER firstTrackedDay => addedOn = "2026-03-05"
    makeTrackedKeyword({
      id: 3,
      cuid: "tk_group_b_rule",
      serpKeywordId: 103,
      keyword: "local ranking",
      groupId: null,
      createdAt: new Date("2026-03-05T10:00:00Z"),
    }),
    // Ungrouped keyword — earliest in project ("2026-01-01")!
    makeTrackedKeyword({
      id: 4,
      cuid: "tk_ungrouped_oldest",
      serpKeywordId: 104,
      keyword: "unrelated brand term",
      groupId: null,
      createdAt: new Date("2026-01-01T08:00:00Z"),
    }),
  ];

  const groups = [
    {
      id: 10,
      cuid: "grp_a",
      projectId: PROJECT_ID,
      name: "Group A (SEO)",
      createdAt: new Date("2026-01-01T00:00:00Z"),
    },
    {
      id: 20,
      cuid: "grp_b",
      projectId: PROJECT_ID,
      name: "Group B (Local & Pinned)",
      createdAt: new Date("2026-01-02T00:00:00Z"),
    },
    {
      id: 30,
      cuid: "grp_empty",
      projectId: PROJECT_ID,
      name: "Group C (Empty)",
      createdAt: new Date("2026-01-03T00:00:00Z"),
    },
  ];

  const groupRules = [
    {
      groupId: 10,
      mode: "contains",
      term: "seo",
      normalizedTerm: "seo",
    },
    {
      groupId: 20,
      mode: "contains",
      term: "seo guide",
      normalizedTerm: "seo guide",
    },
    {
      groupId: 20,
      mode: "contains",
      term: "local",
      normalizedTerm: "local",
    },
  ];

  const serpUnits = [
    {
      id: 101,
      keyword: "seo audit tool",
      normalizedKeyword: "seo audit tool",
      device: "desktop",
      locationCode: 2276,
      languageCode: "de",
    },
    {
      id: 102,
      keyword: "seo guide",
      normalizedKeyword: "seo guide",
      device: "desktop",
      locationCode: 2040,
      languageCode: "de",
    },
    {
      id: 103,
      keyword: "local ranking",
      normalizedKeyword: "local ranking",
      device: "desktop",
      locationCode: 2276,
      languageCode: "de",
    },
    {
      id: 104,
      keyword: "unrelated brand term",
      normalizedKeyword: "unrelated brand term",
      device: "desktop",
      locationCode: 2756,
      languageCode: "de",
    },
  ];

  const summaryRows: WithOwn<RankingSummaryRow>[] = [
    makeSummaryRow(101, "2026-04-28", 5, "https://example.com/audit"),
    makeSummaryRow(101, "2026-04-27", 9, "https://example.com/audit"),
    makeSummaryRow(102, "2026-04-28", 3, "https://example.com/guide"),
    makeSummaryRow(102, "2026-04-27", 4, "https://example.com/guide"),
    // Unit 103 has a partial unknown miss in between, testing coverage-aware change (+4: 12 -> 8)
    makeSummaryRow(103, "2026-04-28", 8, "https://example.com/local"),
    makeSummaryRow(103, "2026-04-27", null, null, 20),
    makeSummaryRow(103, "2026-04-26", 12, "https://example.com/local"),
    makeSummaryRow(104, "2026-04-28", 1, "https://example.com/"),
    makeSummaryRow(104, "2026-04-27", 1, "https://example.com/"),
  ];

  const measurements = [
    {
      serpKeywordId: 101,
      date: "2026-04-28",
      status: "ok",
      depthRequested: 50,
      depthFetched: 50,
      failedPages: [],
    },
    {
      serpKeywordId: 101,
      date: "2026-04-27",
      status: "ok",
      depthRequested: 50,
      depthFetched: 50,
      failedPages: [],
    },
    {
      serpKeywordId: 102,
      date: "2026-04-28",
      status: "ok",
      depthRequested: 50,
      depthFetched: 50,
      failedPages: [],
    },
    {
      serpKeywordId: 102,
      date: "2026-04-27",
      status: "ok",
      depthRequested: 50,
      depthFetched: 50,
      failedPages: [],
    },
    {
      serpKeywordId: 103,
      date: "2026-04-28",
      status: "ok",
      depthRequested: 50,
      depthFetched: 50,
      failedPages: [],
    },
    {
      serpKeywordId: 103,
      date: "2026-04-27",
      status: "partial",
      depthRequested: 50,
      depthFetched: 20,
      failedPages: [3, 4, 5],
    },
    {
      serpKeywordId: 103,
      date: "2026-04-26",
      status: "ok",
      depthRequested: 50,
      depthFetched: 50,
      failedPages: [],
    },
    {
      serpKeywordId: 104,
      date: "2026-04-28",
      status: "ok",
      depthRequested: 50,
      depthFetched: 50,
      failedPages: [],
    },
    {
      serpKeywordId: 104,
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

  const pages = [
    {
      id: 1,
      cuid: "page_audit",
      url: "https://example.com/audit",
      title: "Audit",
      canonicalUrl: null,
    },
    {
      id: 2,
      cuid: "page_guide",
      url: "https://example.com/guide",
      title: "Guide",
      canonicalUrl: null,
    },
    {
      id: 3,
      cuid: "page_local",
      url: "https://example.com/local",
      title: "Local",
      canonicalUrl: null,
    },
  ];

  const volumes = [
    {
      normalizedKeyword: "seo audit tool",
      locationCode: 2276,
      languageCode: "de",
      searchVolume: 1200,
    },
    {
      normalizedKeyword: "seo guide",
      locationCode: 2040,
      languageCode: "de",
      searchVolume: 800,
    },
    {
      normalizedKeyword: "local ranking",
      locationCode: 2276,
      languageCode: "de",
      searchVolume: 600,
    },
    {
      normalizedKeyword: "unrelated brand term",
      locationCode: 2756,
      languageCode: "de",
      searchVolume: 200,
    },
  ];

  const locations = [
    { locationCode: 2276, locationName: "Germany" },
    { locationCode: 2040, locationName: "Austria" },
    { locationCode: 2756, locationName: "Switzerland" },
  ];

  const itemsRows = [
    {
      serpKeywordId: 101,
      date: "2026-04-28",
      items: [
        {
          rank: 2,
          domain: "rival.de",
          url: "https://rival.de/audit",
          title: "Rival Audit",
        },
      ],
    },
    {
      serpKeywordId: 101,
      date: "2026-04-27",
      items: [
        {
          rank: 3,
          domain: "rival.de",
          url: "https://rival.de/audit",
          title: "Rival Audit",
        },
      ],
    },
    {
      serpKeywordId: 102,
      date: "2026-04-28",
      items: [
        {
          rank: 1,
          domain: "rival.de",
          url: "https://rival.de/guide",
          title: "Rival Guide",
        },
      ],
    },
  ];

  return {
    trackedKeywords,
    groups,
    groupRules,
    serpUnits,
    summaryRows,
    measurements,
    competitors,
    pages,
    volumes,
    locations,
    itemsRows,
  };
}

function resetCallCounts() {
  for (const fn of Object.values(mocks)) fn.mockClear();
}

function snapshotRepoCalls() {
  return {
    trackedKeywordListByProject:
      mocks.trackedKeywordListByProject.mock.calls.length,
    trackedKeywordListOrdered:
      mocks.trackedKeywordListOrdered.mock.calls.length,
    trackedKeywordGroupListByProject:
      mocks.trackedKeywordGroupListByProject.mock.calls.length,
    trackedKeywordGroupListRules:
      mocks.trackedKeywordGroupListRules.mock.calls.length,
    trackedCompetitorListByProject:
      mocks.trackedCompetitorListByProject.mock.calls.length,
    pageListByProjectId: mocks.pageListByProjectId.mock.calls.length,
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
  };
}

describe("slim tracked-keyword DTO paths (groups, group-detail, buildTrackedKeywordDtos)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const f = makeFixture();

    mocks.requireProjectAccess.mockResolvedValue({
      id: PROJECT_ID,
      cuid: PROJECT_CUID,
      rootUrl: `https://${DOMAIN}`,
    });
    mocks.trackedKeywordListByProject.mockResolvedValue(f.trackedKeywords);
    mocks.trackedKeywordListOrdered.mockResolvedValue(f.trackedKeywords);
    mocks.trackedKeywordGroupListByProject.mockResolvedValue(f.groups);
    mocks.trackedKeywordGroupListRules.mockResolvedValue(f.groupRules);
    mocks.trackedKeywordGroupFindByProjectAndCuid.mockImplementation(
      async (_pid: number, cuid: string) =>
        f.groups.find((g) => g.cuid === cuid) ?? undefined,
    );
    mocks.trackedCompetitorListByProject.mockResolvedValue(f.competitors);
    mocks.pageListByProjectId.mockResolvedValue(f.pages);
    mocks.serpKeywordFindByIds.mockImplementation(async (ids: number[]) =>
      f.serpUnits.filter((u) => ids.includes(u.id)),
    );
    mocks.serpKeywordFindVolumes.mockImplementation(
      async (keywords: string[]) =>
        f.volumes.filter((v) => keywords.includes(v.normalizedKeyword)),
    );
    mocks.serpOwnPositionListSummariesSince.mockImplementation(
      async (ids: number[]) =>
        f.summaryRows.filter((r) => ids.includes(r.serpKeywordId)),
    );
    mocks.serpRankingListItemsByUnitDates.mockImplementation(
      async (unitDates: { serpKeywordId: number; date: string }[]) =>
        f.itemsRows.filter((row) =>
          unitDates.some(
            (u) => u.serpKeywordId === row.serpKeywordId && u.date === row.date,
          ),
        ),
    );
    mocks.serpMeasurementListByUnitsInRange.mockImplementation(
      async (ids: number[]) =>
        f.measurements.filter((m) => ids.includes(m.serpKeywordId)),
    );
    mocks.dataforseoLocationListByCodes.mockImplementation(
      async (codes: number[]) =>
        f.locations.filter((l) => codes.includes(l.locationCode)),
    );
    mocks.serpDepthOfProject.mockResolvedValue(50);
  });

  it("listTrackedKeywordGroupDtos eliminates 10 redundant queries (15 -> 5) and 0 top-100 JSONB reads while preserving exact parity", async () => {
    const f = makeFixture();
    const groupsWithRules = f.groups.map((g) => ({
      ...g,
      rules: f.groupRules.filter((r) => r.groupId === g.id),
    }));

    // BEFORE: simulate legacy listTrackedKeywordGroupDtos (groups + trackedRows + full listTrackedKeywordDtos)
    resetCallCounts();
    await mocks.trackedKeywordGroupListByProject(PROJECT_ID);
    await mocks.trackedKeywordGroupListRules(f.groups.map((g) => g.id));
    await mocks.trackedKeywordListByProject(PROJECT_ID);
    const fullDtos = await listTrackedKeywordDtos(PROJECT_ID, DOMAIN);
    const positionByCuid = new Map(fullDtos.map((d) => [d.id, d.position]));
    const changeByCuid = new Map(fullDtos.map((d) => [d.id, d.change]));
    const legacyResult = groupsWithRules.map((group) => {
      const members = f.trackedKeywords.filter(
        (row) =>
          resolveTrackedKeywordGroup(
            row.normalizedKeyword,
            row.groupId,
            groupsWithRules,
          )?.id === group.id,
      );
      const position = avgPosition(
        members.map((m) => positionByCuid.get(m.cuid) ?? null),
      );
      const changes = members
        .map((m) => changeByCuid.get(m.cuid))
        .filter((c): c is number => typeof c === "number");
      const change =
        changes.length > 0
          ? Math.round(
              (changes.reduce((sum, c) => sum + c, 0) / changes.length) * 10,
            ) / 10
          : null;
      return {
        id: group.cuid,
        name: group.name,
        keywordCount: members.length,
        avgPosition: position.value,
        rankedCount: position.rankedCount,
        change,
        rules: group.rules.map((r) => ({ mode: r.mode, term: r.term })),
      };
    });
    const beforeCalls = snapshotRepoCalls();
    const beforeTotal = Object.values(beforeCalls).reduce((a, b) => a + b, 0);

    // AFTER: actual slim listTrackedKeywordGroupDtos
    resetCallCounts();
    const actual = await listTrackedKeywordGroupDtos(PROJECT_ID, DOMAIN);
    const afterCalls = snapshotRepoCalls();
    const afterTotal = Object.values(afterCalls).reduce((a, b) => a + b, 0);

    expect(actual).toEqual(legacyResult);
    expect(actual).toEqual([
      {
        id: "grp_a",
        name: "Group A (SEO)",
        keywordCount: 1,
        avgPosition: 3,
        rankedCount: 1,
        change: 1,
        rules: [{ mode: "contains", term: "seo" }],
      },
      {
        id: "grp_b",
        name: "Group B (Local & Pinned)",
        keywordCount: 2,
        avgPosition: 6.5,
        rankedCount: 2,
        change: 4,
        rules: [
          { mode: "contains", term: "seo guide" },
          { mode: "contains", term: "local" },
        ],
      },
      {
        id: "grp_empty",
        name: "Group C (Empty)",
        keywordCount: 0,
        avgPosition: null,
        rankedCount: 0,
        change: null,
        rules: [],
      },
    ]);

    // 14 repo calls (+1 serpDepthOfProject = 15) before -> 5 repo calls after
    expect(beforeTotal).toBe(14);
    expect(afterTotal).toBe(5);
    expect(afterCalls).toEqual({
      trackedKeywordListByProject: 1,
      trackedKeywordListOrdered: 0,
      trackedKeywordGroupListByProject: 1,
      trackedKeywordGroupListRules: 1,
      trackedCompetitorListByProject: 0,
      pageListByProjectId: 0,
      serpKeywordFindByIds: 0,
      serpKeywordFindVolumes: 0,
      serpOwnPositionListSummariesSince: 1,
      serpRankingListItemsByUnitDates: 0,
      serpMeasurementListByUnitsInRange: 1,
      dataforseoLocationListByCodes: 0,
    });

    // Only grouped units (101, 102, 103) were queried — ungrouped unit 104 was excluded!
    expect(mocks.serpOwnPositionListSummariesSince).toHaveBeenCalledWith(
      [101, 102, 103],
      DOMAIN,
      "2026-01-28",
      PROJECT_ID,
    );
  });

  it("getTrackedKeywordGroupDetail scopes SERP/own-position/items/volumes/locations to the single group while preserving project-wide addedOn and cross-group rule priority", async () => {
    // Baseline: full unfiltered listing filtered to grp_b
    const allDtos = await listTrackedKeywordDtos(PROJECT_ID, DOMAIN);
    const expectedGroupB = allDtos.filter((d) => d.groupId === "grp_b");

    resetCallCounts();
    const detail = await getTrackedKeywordGroupDetail(
      USER_ID,
      PROJECT_CUID,
      "grp_b",
    );

    // 1:1 DTO parity with full listing (including addedOn, competitors, rankingPage, volumes, locations)
    expect(detail).toEqual({
      id: "grp_b",
      name: "Group B (Local & Pinned)",
      keywords: expectedGroupB,
    });
    expect(detail.keywords.map((k) => k.id)).toEqual([
      "tk_group_b_pinned",
      "tk_group_b_rule",
    ]);
    // Both keywords in group B were created AFTER project's firstTrackedDay ("2026-01-01",
    // which lives on the ungrouped keyword). If firstTrackedDay had been computed after
    // filtering to group B, tk_group_b_rule ("2026-03-05") would have wrongly become null!
    expect(detail.keywords.map((k) => k.addedOn)).toEqual([
      "2026-04-15",
      "2026-03-05",
    ]);
    // Competitor summary is preserved for group B
    expect(detail.keywords[0]?.competitors.tracked).toBe(1);
    expect(detail.keywords[0]?.competitors.ahead).toBe(1);

    // All downstream queries are strictly scoped to group B's units [101, 103]
    // (NOT 102 from group A despite group B's "seo guide" rule, and NOT ungrouped 104!)
    expect(mocks.serpKeywordFindByIds).toHaveBeenCalledWith([101, 103]);
    expect(mocks.serpOwnPositionListSummariesSince).toHaveBeenCalledWith(
      [101, 103],
      DOMAIN,
      "2026-01-28",
      PROJECT_ID,
    );
    expect(mocks.serpKeywordFindVolumes).toHaveBeenCalledWith([
      "seo audit tool",
      "local ranking",
    ]);
    expect(mocks.dataforseoLocationListByCodes).toHaveBeenCalledWith([2276]);
    const itemUnitIds = new Set(
      (
        mocks.serpRankingListItemsByUnitDates.mock.calls[0]?.[0] as {
          serpKeywordId: number;
          date: string;
        }[]
      ).map((u) => u.serpKeywordId),
    );
    expect([...itemUnitIds].sort((a, b) => a - b)).toEqual([101, 103]);
  });

  it("getTrackedKeywordGroupDetail skips all downstream SERP/competitor/page/volume/location queries for an empty group", async () => {
    resetCallCounts();
    const detail = await getTrackedKeywordGroupDetail(
      USER_ID,
      PROJECT_CUID,
      "grp_empty",
    );

    expect(detail).toEqual({
      id: "grp_empty",
      name: "Group C (Empty)",
      keywords: [],
    });
    expect(mocks.serpKeywordFindByIds).not.toHaveBeenCalled();
    expect(mocks.serpOwnPositionListSummariesSince).not.toHaveBeenCalled();
    expect(mocks.serpRankingListItemsByUnitDates).not.toHaveBeenCalled();
    expect(mocks.trackedCompetitorListByProject).not.toHaveBeenCalled();
    expect(mocks.pageListByProjectId).not.toHaveBeenCalled();
    expect(mocks.serpKeywordFindVolumes).not.toHaveBeenCalled();
    expect(mocks.dataforseoLocationListByCodes).not.toHaveBeenCalled();
  });

  it("buildTrackedKeywordDtos skips tracked_competitors and serp_rankings.items when includeCompetitors is false", async () => {
    resetCallCounts();
    const built = await buildTrackedKeywordDtos(PROJECT_ID, DOMAIN, {
      sinceDate: "2026-01-28",
      includeCompetitors: false,
      pick: () => pickLatestTwo,
    });

    expect(built).toHaveLength(4);
    expect(mocks.trackedCompetitorListByProject).not.toHaveBeenCalled();
    expect(mocks.serpRankingListItemsByUnitDates).not.toHaveBeenCalled();
    for (const { dto } of built) {
      expect(dto.competitors).toEqual({
        top: null,
        ahead: 0,
        onSerp: 0,
        tracked: 0,
      });
    }
    // Non-competitor enrichments remain populated
    expect(built[0]?.dto.searchVolume).toBe(1200);
    expect(built[0]?.dto.locationName).toBe("Germany");
    expect(built[0]?.dto.rankingPage?.id).toBe("page_audit");
    expect(built[0]?.dto.groupId).toBe("grp_b");
  });

  it("buildTrackedKeywordDtos runs volumes and locations in parallel with loadRankingRowsByKeyword once keywordRows resolves", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    let rankingStarted = false;
    let volumesRanDuringRankings = false;
    let locationsRanDuringRankings = false;

    const f = makeFixture();
    mocks.serpKeywordFindByIds.mockImplementation(async (ids: number[]) =>
      f.serpUnits.filter((u) => ids.includes(u.id)),
    );
    mocks.serpOwnPositionListSummariesSince.mockImplementation(
      async (ids: number[]) => {
        rankingStarted = true;
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((r) => setTimeout(r, 25));
        inFlight -= 1;
        return f.summaryRows.filter((r) => ids.includes(r.serpKeywordId));
      },
    );
    mocks.serpKeywordFindVolumes.mockImplementation(async (kw: string[]) => {
      if (rankingStarted && inFlight > 0) volumesRanDuringRankings = true;
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 15));
      inFlight -= 1;
      return f.volumes.filter((v) => kw.includes(v.normalizedKeyword));
    });
    mocks.dataforseoLocationListByCodes.mockImplementation(
      async (codes: number[]) => {
        if (rankingStarted && inFlight > 0) locationsRanDuringRankings = true;
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((r) => setTimeout(r, 15));
        inFlight -= 1;
        return f.locations.filter((l) => codes.includes(l.locationCode));
      },
    );

    await buildTrackedKeywordDtos(PROJECT_ID, DOMAIN, {
      sinceDate: "2026-01-28",
      includeCompetitors: false,
      pick: () => pickLatestTwo,
    });

    expect(volumesRanDuringRankings).toBe(true);
    expect(locationsRanDuringRankings).toBe(true);
    expect(maxInFlight).toBe(3);
  });
});
