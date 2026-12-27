import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  RankingSummaryRow,
  WithOwn,
} from "#server/repositories/serp-own-position.repo";
import type { TrackedKeywordRow } from "#server/repositories/tracked-keyword.repo";
import { keywordMovement } from "~~/shared/utils/rank-movement";

const PROJECT_ID = 88;
const PROJECT_CUID = "proj_callers_slim";
const USER_ID = "user_1";
const DOMAIN = "example.com";

const mocks = vi.hoisted(() => ({
  requireProjectAccess: vi.fn(),
  trackedKeywordListOrdered: vi.fn(),
  trackedKeywordGroupListByProject: vi.fn(),
  trackedKeywordGroupListRules: vi.fn(),
  trackedCompetitorListByProject: vi.fn(),
  pageListByProjectId: vi.fn(),
  serpKeywordFindByIds: vi.fn(),
  serpKeywordFindVolumes: vi.fn(),
  serpOwnPositionListSummariesSince: vi.fn(),
  serpRankingListItemsByUnitDates: vi.fn(),
  serpMeasurementListByUnitsInRange: vi.fn(),
  dataforseoLocationListByCodes: vi.fn(),
  dataforseoLocationFindByCode: vi.fn(),
  serpDepthOfProject: vi.fn(),
}));

vi.mock("#server/db", () => ({ db: {} }));

vi.mock("#server/services/projects/access", () => ({
  requireProjectAccess: mocks.requireProjectAccess,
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
  findByCode: mocks.dataforseoLocationFindByCode,
}));

vi.mock("#server/services/serp/depth", () => ({
  serpDepthOfProject: mocks.serpDepthOfProject,
}));

const {
  buildTrackedKeywordDtos,
  listTrackedKeywordDtos,
  listTrackedKeywordMovements,
  pickLatestTwo,
} = await import("../list");
const { listSerpKeywordsForMcp } = await import("../mcp-keywords");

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
  const trackedKeywords: TrackedKeywordRow[] = [
    // Active, moved up: 12 -> 4 (with partial unknown miss on 2026-04-27 skipped by pickLatestTwo)
    makeTrackedKeyword({
      id: 1,
      cuid: "tk_moved",
      serpKeywordId: 201,
      keyword: "seo audit tool",
      targetPageUrl: "https://example.com/audit",
      groupId: 10,
      createdAt: new Date("2026-04-10T10:00:00Z"),
    }),
    // Active, left complete depth-30 list: 6 -> null (depth 30)
    makeTrackedKeyword({
      id: 2,
      cuid: "tk_left",
      serpKeywordId: 202,
      keyword: "local seo guide",
      createdAt: new Date("2026-04-08T10:00:00Z"),
    }),
    // Active, positionUnknown on current day (partial list depth 20, own domain not found)
    makeTrackedKeyword({
      id: 3,
      cuid: "tk_unknown",
      serpKeywordId: 203,
      keyword: "technical crawl",
      createdAt: new Date("2026-04-05T10:00:00Z"),
    }),
    // Active, pending (never measured)
    makeTrackedKeyword({
      id: 4,
      cuid: "tk_pending",
      serpKeywordId: 204,
      keyword: "brand new query",
      createdAt: new Date("2026-04-03T10:00:00Z"),
    }),
    // Inactive keyword — MUST be filtered out before loadRankingRowsByKeyword!
    makeTrackedKeyword({
      id: 5,
      cuid: "tk_inactive",
      serpKeywordId: 205,
      keyword: "paused term",
      active: false,
      createdAt: new Date("2026-01-01T08:00:00Z"),
    }),
  ];

  const groups = [
    {
      id: 10,
      cuid: "grp_core",
      projectId: PROJECT_ID,
      name: "Core SEO",
      createdAt: new Date("2026-01-01T00:00:00Z"),
    },
  ];
  const groupRules = [
    {
      groupId: 10,
      mode: "contains",
      term: "seo",
      normalizedTerm: "seo",
    },
  ];

  const serpUnits = [
    {
      id: 201,
      keyword: "seo audit tool",
      normalizedKeyword: "seo audit tool",
      device: "desktop",
      locationCode: 2276,
      languageCode: "de",
    },
    {
      id: 202,
      keyword: "local seo guide",
      normalizedKeyword: "local seo guide",
      device: "mobile",
      locationCode: 2040,
      languageCode: "de",
    },
    {
      id: 203,
      keyword: "technical crawl",
      normalizedKeyword: "technical crawl",
      device: "desktop",
      locationCode: 9999, // unknown location code -> locationName: null
      languageCode: "en",
    },
    {
      id: 204,
      keyword: "brand new query",
      normalizedKeyword: "brand new query",
      device: "desktop",
      locationCode: 2276,
      languageCode: "de",
    },
    {
      id: 205,
      keyword: "paused term",
      normalizedKeyword: "paused term",
      device: "desktop",
      locationCode: 2276,
      languageCode: "de",
    },
  ];

  const summaryRows: WithOwn<RankingSummaryRow>[] = [
    // Unit 201: 12 (depth 50) -> partial miss (depth 20, unknown) -> 4 (depth 50)
    makeSummaryRow(201, "2026-04-28", 4, "https://example.com/audit", 50),
    makeSummaryRow(201, "2026-04-27", null, null, 20),
    makeSummaryRow(201, "2026-04-26", 12, "https://example.com/audit", 50),
    // Unit 202: 6 (depth 50) -> null (complete depth 30) => left 6 -> 30+
    makeSummaryRow(202, "2026-04-28", null, null, 30),
    makeSummaryRow(202, "2026-04-27", 6, "https://example.com/local", 50),
    // Unit 203: 9 (depth 50) -> null (partial depth 20, unknown) => positionUnknown: true, movement: null
    makeSummaryRow(203, "2026-04-28", null, null, 20),
    makeSummaryRow(203, "2026-04-27", 9, "https://example.com/crawl", 50),
    // Unit 205 (inactive): 20 -> 2 (huge swing, must NOT be loaded by listTrackedKeywordMovements)
    makeSummaryRow(205, "2026-04-28", 2, "https://example.com/paused", 50),
    makeSummaryRow(205, "2026-04-27", 20, "https://example.com/paused", 50),
  ];

  const measurements = [
    {
      serpKeywordId: 201,
      date: "2026-04-28",
      status: "ok",
      depthRequested: 50,
      depthFetched: 50,
      failedPages: [],
    },
    {
      serpKeywordId: 201,
      date: "2026-04-27",
      status: "partial",
      depthRequested: 50,
      depthFetched: 20,
      failedPages: [3, 4, 5],
    },
    {
      serpKeywordId: 201,
      date: "2026-04-26",
      status: "ok",
      depthRequested: 50,
      depthFetched: 50,
      failedPages: [],
    },
    {
      serpKeywordId: 202,
      date: "2026-04-28",
      status: "ok",
      depthRequested: 30,
      depthFetched: 30,
      failedPages: [],
    },
    {
      serpKeywordId: 202,
      date: "2026-04-27",
      status: "ok",
      depthRequested: 50,
      depthFetched: 50,
      failedPages: [],
    },
    {
      serpKeywordId: 203,
      date: "2026-04-28",
      status: "partial",
      depthRequested: 50,
      depthFetched: 20,
      failedPages: [3, 4, 5],
    },
    {
      serpKeywordId: 203,
      date: "2026-04-27",
      status: "ok",
      depthRequested: 50,
      depthFetched: 50,
      failedPages: [],
    },
    {
      serpKeywordId: 205,
      date: "2026-04-28",
      status: "ok",
      depthRequested: 50,
      depthFetched: 50,
      failedPages: [],
    },
    {
      serpKeywordId: 205,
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
      label: "Rival",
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
  ];

  const volumes = [
    {
      normalizedKeyword: "seo audit tool",
      locationCode: 2276,
      languageCode: "de",
      searchVolume: 1500,
    },
  ];

  const locations = [
    {
      locationCode: 2276,
      locationName: "Germany",
      countryIsoCode: "DE",
      locationType: "Country",
      defaultLanguageCode: "de",
    },
    {
      locationCode: 2040,
      locationName: "Austria",
      countryIsoCode: "AT",
      locationType: "Country",
      defaultLanguageCode: "de",
    },
  ];

  const itemsRows = [
    {
      serpKeywordId: 201,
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
      serpKeywordId: 201,
      date: "2026-04-26",
      items: [
        {
          rank: 15,
          domain: "rival.de",
          url: "https://rival.de/audit",
          title: "Rival Audit",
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

function resetCalls() {
  for (const fn of Object.values(mocks)) fn.mockClear();
}

describe("listTrackedKeywordMovements, buildTrackedKeywordDtos options & listSerpKeywordsForMcp", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const f = makeFixture();

    mocks.requireProjectAccess.mockResolvedValue({
      id: PROJECT_ID,
      cuid: PROJECT_CUID,
      rootUrl: `https://${DOMAIN}`,
    });
    mocks.trackedKeywordListOrdered.mockResolvedValue(f.trackedKeywords);
    mocks.trackedKeywordGroupListByProject.mockResolvedValue(f.groups);
    mocks.trackedKeywordGroupListRules.mockResolvedValue(f.groupRules);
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
    mocks.dataforseoLocationFindByCode.mockImplementation(
      async (code: number) =>
        f.locations.find((l) => l.locationCode === code) ?? undefined,
    );
    mocks.serpDepthOfProject.mockResolvedValue(50);
  });

  it("listTrackedKeywordMovements matches listTrackedKeywordDtos on all active movement fields and makes 0 group/competitor/JSONB/page/volume/location calls", async () => {
    const fullDtos = await listTrackedKeywordDtos(PROJECT_ID, DOMAIN);
    const activeDtos = fullDtos.filter((d) => d.active);

    resetCalls();
    const movements = await listTrackedKeywordMovements(PROJECT_ID, DOMAIN);

    // Parity on every field shared with TrackedKeywordDto
    expect(movements).toHaveLength(activeDtos.length);
    for (let i = 0; i < movements.length; i += 1) {
      const m = movements[i]!;
      const dto = activeDtos[i]!;
      expect({
        id: m.id,
        keyword: m.keyword,
        active: m.active,
        pending: m.pending,
        position: m.position,
        previousPosition: m.previousPosition,
        positionUnknown: m.positionUnknown,
        checkedDepth: m.checkedDepth,
        measuredOn: m.measuredOn,
        movement: m.movement,
      }).toEqual({
        id: dto.id,
        keyword: dto.keyword,
        active: dto.active,
        pending: dto.pending,
        position: dto.position,
        previousPosition: dto.previousPosition,
        positionUnknown: dto.positionUnknown,
        checkedDepth: dto.checkedDepth,
        measuredOn: dto.measuredOn,
        movement: dto.movement,
      });
      expect(keywordMovement(m)).toEqual(keywordMovement(dto));
    }

    // Explicit edge-case assertions (including previousCheckedDepth)
    expect(movements).toEqual([
      {
        id: "tk_moved",
        keyword: "seo audit tool",
        active: true,
        pending: false,
        position: 4,
        previousPosition: 12,
        positionUnknown: false,
        checkedDepth: 50,
        previousCheckedDepth: 50,
        measuredOn: "2026-04-28",
        movement: { kind: "moved", from: 12, to: 4 },
      },
      {
        id: "tk_left",
        keyword: "local seo guide",
        active: true,
        pending: false,
        position: null,
        previousPosition: 6,
        positionUnknown: false,
        checkedDepth: 30,
        previousCheckedDepth: 50,
        measuredOn: "2026-04-28",
        movement: { kind: "left", from: 6, depth: 30 },
      },
      {
        id: "tk_unknown",
        keyword: "technical crawl",
        active: true,
        pending: false,
        position: null,
        previousPosition: 9,
        positionUnknown: true,
        checkedDepth: 20,
        previousCheckedDepth: 50,
        measuredOn: "2026-04-28",
        movement: null,
      },
      {
        id: "tk_pending",
        keyword: "brand new query",
        active: true,
        pending: true,
        position: null,
        previousPosition: null,
        positionUnknown: false,
        checkedDepth: null,
        previousCheckedDepth: null,
        measuredOn: null,
        movement: null,
      },
    ]);

    // Inactive keyword (unit 205) must NOT be passed to loadRankingRowsByKeyword
    expect(mocks.serpOwnPositionListSummariesSince).toHaveBeenCalledWith(
      [201, 202, 203, 204],
      DOMAIN,
      "2026-01-28",
      PROJECT_ID,
    );

    // Zero calls to skipped tables
    expect(mocks.trackedKeywordGroupListByProject).not.toHaveBeenCalled();
    expect(mocks.trackedKeywordGroupListRules).not.toHaveBeenCalled();
    expect(mocks.trackedCompetitorListByProject).not.toHaveBeenCalled();
    expect(mocks.serpRankingListItemsByUnitDates).not.toHaveBeenCalled();
    expect(mocks.pageListByProjectId).not.toHaveBeenCalled();
    expect(mocks.serpKeywordFindByIds).not.toHaveBeenCalled();
    expect(mocks.serpKeywordFindVolumes).not.toHaveBeenCalled();
    expect(mocks.dataforseoLocationListByCodes).not.toHaveBeenCalled();
  });

  it("listTrackedKeywordMovements short-circuits with 0 SERP queries when all keywords are inactive", async () => {
    mocks.trackedKeywordListOrdered.mockResolvedValue([
      makeTrackedKeyword({
        id: 5,
        cuid: "tk_inactive",
        serpKeywordId: 205,
        keyword: "paused term",
        active: false,
      }),
    ]);

    resetCalls();
    const movements = await listTrackedKeywordMovements(PROJECT_ID, DOMAIN);

    expect(movements).toEqual([]);
    expect(mocks.trackedKeywordListOrdered).toHaveBeenCalledTimes(1);
    expect(mocks.serpOwnPositionListSummariesSince).not.toHaveBeenCalled();
    expect(mocks.serpMeasurementListByUnitsInRange).not.toHaveBeenCalled();
  });

  it("buildTrackedKeywordDtos honors includeGroups/includePages/includeVolumes/includeLocations and competitorPairFilter", async () => {
    resetCalls();
    const built = await buildTrackedKeywordDtos(PROJECT_ID, DOMAIN, {
      sinceDate: "2026-01-28",
      pick: () => pickLatestTwo,
      includeGroups: false,
      includePages: false,
      includeVolumes: false,
      includeLocations: false,
      competitorPairFilter: (tracked) => tracked.cuid === "tk_moved",
    });

    expect(mocks.trackedKeywordGroupListByProject).not.toHaveBeenCalled();
    expect(mocks.trackedKeywordGroupListRules).not.toHaveBeenCalled();
    expect(mocks.pageListByProjectId).not.toHaveBeenCalled();
    expect(mocks.serpKeywordFindVolumes).not.toHaveBeenCalled();
    expect(mocks.dataforseoLocationListByCodes).not.toHaveBeenCalled();

    // Only tk_moved (unit 201)'s two days are requested from serp_rankings.items
    expect(mocks.serpRankingListItemsByUnitDates).toHaveBeenCalledTimes(1);
    expect(mocks.serpRankingListItemsByUnitDates).toHaveBeenCalledWith(
      [
        { serpKeywordId: 201, date: "2026-04-28" },
        { serpKeywordId: 201, date: "2026-04-26" },
      ],
      PROJECT_ID,
    );

    const moved = built.find((b) => b.tracked.cuid === "tk_moved")!.dto;
    expect(moved.groupId).toBeNull();
    expect(moved.groupName).toBeNull();
    expect(moved.groupIsManual).toBe(false);
    expect(moved.rankingPage).toBeNull();
    expect(moved.searchVolume).toBeNull();
    expect(moved.locationName).toBeNull();
    expect(moved.competitors.top).toMatchObject({
      domain: "rival.de",
      rank: 2,
      wasAhead: false,
    });

    // When competitorPairFilter matches 0 pairs, listItemsByUnitDates is skipped completely
    resetCalls();
    await buildTrackedKeywordDtos(PROJECT_ID, DOMAIN, {
      sinceDate: "2026-01-28",
      pick: () => pickLatestTwo,
      competitorPairFilter: () => false,
    });
    expect(mocks.serpRankingListItemsByUnitDates).not.toHaveBeenCalled();
  });

  it("listSerpKeywordsForMcp makes 0 getLocationByCode / competitor / JSONB / page / volume calls with identical output", async () => {
    // Baseline matching the previous listTrackedKeywordDtos + getLocationByCode behavior
    const fullDtos = await listTrackedKeywordDtos(PROJECT_ID, DOMAIN);
    const f = makeFixture();
    const expected = {
      keywords: fullDtos.map((k) => ({
        trackedKeywordCuid: k.id,
        keyword: k.keyword,
        locationCode: k.locationCode,
        locationName:
          f.locations.find((l) => l.locationCode === k.locationCode)
            ?.locationName ?? null,
        languageCode: k.languageCode,
        device: k.device,
        fetchFrequency: k.fetchFrequency,
        active: k.active,
        position: k.position,
        positionUnknown: k.positionUnknown,
        checkedDepth: k.checkedDepth,
        targetPageUrl: k.targetPageUrl,
        groupName: k.groupName,
      })),
    };

    resetCalls();
    const actual = await listSerpKeywordsForMcp({
      userId: USER_ID,
      projectCuid: PROJECT_CUID,
    });

    expect(actual).toEqual(expected);
    // Verify locationName (known + unknown null) and groupName are intact
    expect(
      actual.keywords.map((k) => [
        k.trackedKeywordCuid,
        k.locationName,
        k.groupName,
      ]),
    ).toEqual([
      ["tk_moved", "Germany", "Core SEO"],
      ["tk_left", "Austria", "Core SEO"],
      ["tk_unknown", null, null],
      ["tk_pending", "Germany", null],
      ["tk_inactive", "Germany", null],
    ]);

    // 0 N+1 location lookups, 0 competitor/JSONB/page/volume queries
    expect(mocks.dataforseoLocationFindByCode).not.toHaveBeenCalled();
    expect(mocks.trackedCompetitorListByProject).not.toHaveBeenCalled();
    expect(mocks.serpRankingListItemsByUnitDates).not.toHaveBeenCalled();
    expect(mocks.pageListByProjectId).not.toHaveBeenCalled();
    expect(mocks.serpKeywordFindVolumes).not.toHaveBeenCalled();
    // Batch location lookup + groups still run once
    expect(mocks.dataforseoLocationListByCodes).toHaveBeenCalledTimes(1);
    expect(mocks.trackedKeywordGroupListByProject).toHaveBeenCalledTimes(1);
  });
});
