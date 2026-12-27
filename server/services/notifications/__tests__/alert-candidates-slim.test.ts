import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  RankingSummaryRow,
  WithOwn,
} from "#server/repositories/serp-own-position.repo";
import type { TrackedKeywordRow } from "#server/repositories/tracked-keyword.repo";
import { detectProjectAlerts } from "#server/services/notifications/alert-rules";

const PROJECT_ID = 99;
const DOMAIN = "example.com";
// Run at 12:00 UTC so 04:00 UTC measurements on 2026-04-28 are well past ALERT_SETTLE_MS.
const NOW = new Date("2026-04-28T12:00:00.000Z");

const mocks = vi.hoisted(() => ({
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
  serpDepthOfProject: vi.fn(),
  serpTaskLogFindOpen: vi.fn(),
}));

vi.mock("#server/db", () => ({ db: {} }));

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
}));

vi.mock("#server/repositories/serp-task-log.repo", () => ({
  findOpenSerpKeywordIds: mocks.serpTaskLogFindOpen,
}));

vi.mock("#server/services/serp/depth", () => ({
  serpDepthOfProject: mocks.serpDepthOfProject,
}));

const { loadAlertCandidates } = await import("../alert-candidates");

function makeTracked(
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
    alertEvaluatedThrough: "2026-04-27",
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  };
}

function makeSummary(
  serpKeywordId: number,
  date: string,
  rank: number | null,
): WithOwn<RankingSummaryRow> {
  return {
    serpKeywordId,
    date,
    features: [],
    fetchedAt: new Date(`${date}T04:00:00Z`),
    resultCount: 50,
    seResultsCount: 1000,
    own: {
      rank,
      url: rank !== null ? `https://${DOMAIN}/p/${serpKeywordId}` : null,
      title: rank !== null ? `Title ${serpKeywordId}` : null,
      duplicateUrls: [],
    },
  };
}

function makeMeasurement(serpKeywordId: number, date: string) {
  return {
    serpKeywordId,
    date,
    status: "ok",
    depthRequested: 50,
    depthFetched: 50,
    failedPages: [],
  };
}

describe("loadAlertCandidates slim DTO & competitorPairFilter", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.serpDepthOfProject.mockResolvedValue(50);
    mocks.serpTaskLogFindOpen.mockResolvedValue([]);
    mocks.trackedCompetitorListByProject.mockResolvedValue([
      {
        id: 1,
        cuid: "comp_1",
        projectId: PROJECT_ID,
        domain: "rival.de",
        label: "Rival",
        createdAt: new Date("2026-01-01T00:00:00Z"),
      },
    ]);
  });

  it("skips groups/pages/locations, keeps searchVolume, filters listItemsByUnitDates to evaluate + rank <= 30 + non-null previous, and detects competitor overtakes", async () => {
    const tracked: TrackedKeywordRow[] = [
      // 1. Eligible evaluate, rank 8 (<= 30), previous 7 (non-null) -> SHOULD fetch JSONB & detect overtake
      makeTracked({
        id: 1,
        cuid: "tk_overtaken",
        serpKeywordId: 301,
        keyword: "overtaken keyword",
      }),
      // 2. Non-evaluate (already evaluated through 2026-04-28 -> kind: "none") -> SKIP JSONB
      makeTracked({
        id: 2,
        cuid: "tk_none",
        serpKeywordId: 302,
        keyword: "already evaluated",
        alertEvaluatedThrough: "2026-04-28",
      }),
      // 3. Non-evaluate (inactive -> kind: "silent") -> SKIP JSONB
      makeTracked({
        id: 3,
        cuid: "tk_silent",
        serpKeywordId: 303,
        keyword: "paused keyword",
        active: false,
      }),
      // 4. Evaluate, rank 31 (> ALERT_MAX_POSITION) -> SKIP JSONB
      makeTracked({
        id: 4,
        cuid: "tk_deep",
        serpKeywordId: 304,
        keyword: "deep rank keyword",
      }),
      // 5. Evaluate, current rank null (lost from pos 5) -> SKIP JSONB (lost alert still fires!)
      makeTracked({
        id: 5,
        cuid: "tk_lost",
        serpKeywordId: 305,
        keyword: "lost keyword",
      }),
      // 6. Evaluate, previous rank null -> SKIP JSONB (cannot confirm overtake without previous rank)
      makeTracked({
        id: 6,
        cuid: "tk_prev_null",
        serpKeywordId: 306,
        keyword: "newly ranked keyword",
      }),
    ];

    const units = tracked.map((t) => ({
      id: t.serpKeywordId,
      keyword: t.keyword,
      normalizedKeyword: t.normalizedKeyword,
      device: "desktop",
      locationCode: 2276,
      languageCode: "de",
    }));

    const summaries: WithOwn<RankingSummaryRow>[] = [
      makeSummary(301, "2026-04-28", 8),
      makeSummary(301, "2026-04-27", 7),
      makeSummary(302, "2026-04-28", 5),
      makeSummary(302, "2026-04-27", 5),
      makeSummary(303, "2026-04-28", 4),
      makeSummary(303, "2026-04-27", 6),
      makeSummary(304, "2026-04-28", 31),
      makeSummary(304, "2026-04-27", 29),
      makeSummary(305, "2026-04-28", null),
      makeSummary(305, "2026-04-27", 5),
      makeSummary(306, "2026-04-28", 9),
      makeSummary(306, "2026-04-27", null),
    ];

    const measurements = summaries.map((s) =>
      makeMeasurement(s.serpKeywordId, s.date),
    );

    const volumes = [
      {
        normalizedKeyword: "overtaken keyword",
        locationCode: 2276,
        languageCode: "de",
        searchVolume: 4200,
      },
      {
        normalizedKeyword: "lost keyword",
        locationCode: 2276,
        languageCode: "de",
        searchVolume: 1900,
      },
    ];

    const itemsRows = [
      // Competitor rival.de moved from rank 12 (behind us at 7) to rank 3 (ahead of us at 8) -> overtaken!
      {
        serpKeywordId: 301,
        date: "2026-04-28",
        items: [
          {
            rank: 3,
            domain: "rival.de",
            url: "https://rival.de/p",
            title: "Rival",
          },
        ],
      },
      {
        serpKeywordId: 301,
        date: "2026-04-27",
        items: [
          {
            rank: 12,
            domain: "rival.de",
            url: "https://rival.de/p",
            title: "Rival",
          },
        ],
      },
    ];

    mocks.trackedKeywordListOrdered.mockResolvedValue(tracked);
    mocks.serpKeywordFindByIds.mockResolvedValue(units);
    mocks.serpKeywordFindVolumes.mockResolvedValue(volumes);
    mocks.serpOwnPositionListSummariesSince.mockResolvedValue(summaries);
    mocks.serpMeasurementListByUnitsInRange.mockResolvedValue(measurements);
    mocks.serpRankingListItemsByUnitDates.mockImplementation(
      async (unitDates: { serpKeywordId: number; date: string }[]) =>
        itemsRows.filter((row) =>
          unitDates.some(
            (u) => u.serpKeywordId === row.serpKeywordId && u.date === row.date,
          ),
        ),
    );

    const candidates = await loadAlertCandidates(PROJECT_ID, DOMAIN, NOW);

    // Skipped tables: groups, group rules, pages, locations
    expect(mocks.trackedKeywordGroupListByProject).not.toHaveBeenCalled();
    expect(mocks.trackedKeywordGroupListRules).not.toHaveBeenCalled();
    expect(mocks.pageListByProjectId).not.toHaveBeenCalled();
    expect(mocks.dataforseoLocationListByCodes).not.toHaveBeenCalled();

    // Preserved: volumes
    expect(mocks.serpKeywordFindVolumes).toHaveBeenCalledTimes(1);

    // Competitor JSONB read ONLY for unit 301 (not 302/303/304/305/306!)
    expect(mocks.serpRankingListItemsByUnitDates).toHaveBeenCalledTimes(1);
    expect(mocks.serpRankingListItemsByUnitDates).toHaveBeenCalledWith(
      [
        { serpKeywordId: 301, date: "2026-04-28" },
        { serpKeywordId: 301, date: "2026-04-27" },
      ],
      PROJECT_ID,
    );

    // Run detectProjectAlerts over evaluated candidates and assert overtake + lost + searchVolume
    const evaluated = candidates.flatMap((c) =>
      c.decision.kind === "evaluate"
        ? [
            {
              keyword: c.dto,
              measuredOn: c.decision.current.date,
              history: c.history,
            },
          ]
        : [],
    );
    const alerts = detectProjectAlerts(evaluated);

    expect(alerts).toEqual([
      {
        kind: "lost",
        keyword: "lost keyword",
        previousPosition: 5,
        position: null,
        searchVolume: 1900,
        measuredOn: "2026-04-28",
      },
      {
        kind: "overtaken",
        keyword: "overtaken keyword",
        previousPosition: 7,
        position: 8,
        searchVolume: 4200,
        measuredOn: "2026-04-28",
        competitorDomain: "rival.de",
        competitorPosition: 3,
      },
    ]);
  });

  it("skips listItemsByUnitDates completely when 0 rows satisfy the competitor filter", async () => {
    const tracked: TrackedKeywordRow[] = [
      makeTracked({
        id: 1,
        cuid: "tk_none",
        serpKeywordId: 401,
        keyword: "unchanged already evaluated",
        alertEvaluatedThrough: "2026-04-28",
      }),
      makeTracked({
        id: 2,
        cuid: "tk_deep",
        serpKeywordId: 402,
        keyword: "deep keyword",
      }),
    ];

    mocks.trackedKeywordListOrdered.mockResolvedValue(tracked);
    mocks.serpKeywordFindByIds.mockResolvedValue(
      tracked.map((t) => ({
        id: t.serpKeywordId,
        keyword: t.keyword,
        normalizedKeyword: t.normalizedKeyword,
        device: "desktop",
        locationCode: 2276,
        languageCode: "de",
      })),
    );
    mocks.serpKeywordFindVolumes.mockResolvedValue([]);
    mocks.serpOwnPositionListSummariesSince.mockResolvedValue([
      makeSummary(401, "2026-04-28", 3),
      makeSummary(401, "2026-04-27", 3),
      makeSummary(402, "2026-04-28", 45),
      makeSummary(402, "2026-04-27", 42),
    ]);
    mocks.serpMeasurementListByUnitsInRange.mockResolvedValue([
      makeMeasurement(401, "2026-04-28"),
      makeMeasurement(401, "2026-04-27"),
      makeMeasurement(402, "2026-04-28"),
      makeMeasurement(402, "2026-04-27"),
    ]);

    const candidates = await loadAlertCandidates(PROJECT_ID, DOMAIN, NOW);

    expect(candidates).toHaveLength(2);
    expect(mocks.serpRankingListItemsByUnitDates).not.toHaveBeenCalled();
  });
});
