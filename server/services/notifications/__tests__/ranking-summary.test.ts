import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RankingSummaryProps } from "#server/emails/templates/rankingSummary";
import * as serpRankingRepo from "#server/repositories/serp-ranking.repo";
import * as trackedCompetitorRepo from "#server/repositories/tracked-competitor.repo";
import * as competitorBoardService from "#server/services/serp/competitor-board";
import type { CoverageMeasurement } from "#server/services/serp/coverage";
import * as trendService from "#server/services/serp/trend";
import {
  lastCompleteWeek,
  loadWeekHeadline,
  previousWindow,
  runRankingSummaryForProject,
} from "../ranking-summary";

type OwnPositionRow = {
  serpKeywordId: number;
  date: string;
  resultCount: number;
  seResultsCount: number | null;
  own: {
    rank: number | null;
    url: string | null;
    title: string | null;
    duplicateUrls: string[];
  };
};

type RankingItemRow = {
  serpKeywordId: number;
  date: string;
  items: { rank: number; domain: string; url: string; title: string }[];
  seResultsCount: number | null;
  featureItems?: unknown[];
};

const state = vi.hoisted(() => ({
  tracked: [] as {
    cuid: string;
    keyword: string;
    serpKeywordId: number;
    active: boolean;
  }[],
  competitors: [] as { cuid: string; domain: string; label: string | null }[],
  keywordRows: [] as {
    id: number;
    keyword: string;
    normalizedKeyword: string;
    locationCode: number;
    languageCode: string;
    fetchFrequency: string;
  }[],
  volumeRows: [] as {
    normalizedKeyword: string;
    locationCode: number;
    languageCode: string;
    searchVolume: number;
  }[],
  ownPositions: [] as OwnPositionRow[],
  rankings: [] as RankingItemRow[],
  measurements: [] as CoverageMeasurement[],
}));

vi.mock("#server/db", () => ({
  db: {},
}));
vi.mock("#server/infra/logger", () => ({
  componentLogger: () => ({
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  }),
}));
vi.mock("#server/repositories/tracked-keyword.repo", () => ({
  listByProject: vi.fn(async () => state.tracked),
  listActiveSerpKeywordIdsByProject: vi.fn(async () =>
    state.tracked
      .filter((t) => t.active)
      .map((t) => ({ serpKeywordId: t.serpKeywordId })),
  ),
}));
vi.mock("#server/repositories/tracked-competitor.repo", () => ({
  listByProject: vi.fn(async () => state.competitors),
}));
vi.mock("#server/repositories/serp-keyword.repo", () => ({
  findByIds: vi.fn(async () => state.keywordRows),
  findVolumesByNormalizedKeywords: vi.fn(async () => state.volumeRows),
}));
vi.mock("#server/repositories/serp-own-position.repo", () => ({
  listRange: vi.fn(
    async (_ids: number[], _domain: string, from: string, to: string) =>
      state.ownPositions.filter((r) => r.date >= from && r.date <= to),
  ),
}));
vi.mock("#server/repositories/serp-ranking.repo", () => ({
  listDateItemsAndFeatureItemsBySerpKeywordIdsInRange: vi.fn(
    async (_ids: number[], from: string, to: string) =>
      state.rankings
        .filter((r) => r.date >= from && r.date <= to)
        .map((r) => ({ ...r, featureItems: r.featureItems ?? [] })),
  ),
  listDateItemsBySerpKeywordIdsInRange: vi.fn(
    async (_ids: number[], from: string, to: string) =>
      state.rankings
        .filter((r) => r.date >= from && r.date <= to)
        .map(({ featureItems: _f, ...rest }) => rest),
  ),
  listItemsByUnitDates: vi.fn(
    async (pairs: readonly { serpKeywordId: number; date: string }[]) => {
      const wanted = new Set(pairs.map((p) => `${p.serpKeywordId}|${p.date}`));
      return state.rankings
        .filter((r) => wanted.has(`${r.serpKeywordId}|${r.date}`))
        .map(({ featureItems: _f, ...rest }) => rest);
    },
  ),
}));
vi.mock("#server/repositories/serp-keyword-frequency-change.repo", () => ({
  listSince: vi.fn(async () => []),
}));
vi.mock("#server/repositories/serp-measurement.repo", () => ({
  listByUnitsInRange: vi.fn(async (_ids: number[], from: string, to: string) =>
    state.measurements.filter((m) => m.date >= from && m.date <= to),
  ),
}));
vi.mock("#server/services/serp/depth", () => ({
  serpDepthOfProject: vi.fn(async () => 100),
}));
vi.mock("#server/repositories/gsc-daily.repo", () => ({
  latestDateByProjectId: vi.fn(async () => null),
}));
vi.mock("#server/repositories/gsc-daily-query.repo", () => ({
  topQueriesByClicksInWindow: vi.fn(async () => []),
}));
vi.mock("#server/repositories/gsc-property.repo", () => ({
  findByProjectIds: vi.fn(async () => []),
}));
vi.mock("#server/services/notifications/mail-switch", () => ({
  projectMailsAllowed: vi.fn(async () => true),
}));

const TODAY = "2026-09-07"; // Monday -> window 2026-08-31..2026-09-06, prior 2026-08-24..2026-08-30

const projectContext = {
  projectId: 42,
  projectCuid: "proj_42",
  projectName: "Own Site",
  rootUrl: "https://www.own-site.de",
  ownerEmail: "owner@own-site.de",
  ownerLocale: "de" as const,
  ownerId: "user_1",
  organizationId: null,
  mailsEnabled: true,
  weeklyReportEnabled: true,
};

function seedKeywords() {
  state.competitors = [
    { cuid: "comp_1", domain: "rival-a.de", label: "Rival A" },
  ];
  state.tracked = [
    { cuid: "kw_1", keyword: "hochzeit", serpKeywordId: 1, active: true },
    { cuid: "kw_2", keyword: "portrait", serpKeywordId: 2, active: true },
  ];
  state.keywordRows = [
    {
      id: 1,
      keyword: "hochzeit",
      normalizedKeyword: "hochzeit",
      locationCode: 2276,
      languageCode: "de",
      fetchFrequency: "high",
    },
    {
      id: 2,
      keyword: "portrait",
      normalizedKeyword: "portrait",
      locationCode: 2276,
      languageCode: "de",
      fetchFrequency: "high",
    },
  ];
  state.volumeRows = [
    {
      normalizedKeyword: "hochzeit",
      locationCode: 2276,
      languageCode: "de",
      searchVolume: 1200,
    },
    {
      normalizedKeyword: "portrait",
      locationCode: 2276,
      languageCode: "de",
      searchVolume: 800,
    },
  ];
}

function addDay(
  serpKeywordId: number,
  date: string,
  items: { rank: number; domain: string; url: string; title: string }[],
  opts: {
    ownRank: number | null;
    ownUrl: string | null;
    resultCount?: number;
    seResultsCount?: number | null;
    measurement?: Partial<CoverageMeasurement>;
  },
) {
  state.rankings.push({
    serpKeywordId,
    date,
    items,
    seResultsCount: opts.seResultsCount ?? 1000,
    featureItems: [],
  });
  state.ownPositions.push({
    serpKeywordId,
    date,
    resultCount: opts.resultCount ?? 100,
    seResultsCount: opts.seResultsCount ?? 1000,
    own: {
      rank: opts.ownRank,
      url: opts.ownUrl,
      title: opts.ownUrl ? "Own" : null,
      duplicateUrls: [],
    },
  });
  if (opts.measurement) {
    state.measurements.push({
      serpKeywordId,
      date,
      status: opts.measurement.status ?? "ok",
      depthRequested: opts.measurement.depthRequested ?? 100,
      depthFetched: opts.measurement.depthFetched ?? 100,
    });
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  state.tracked = [];
  state.competitors = [];
  state.keywordRows = [];
  state.volumeRows = [];
  state.ownPositions = [];
  state.rankings = [];
  state.measurements = [];
});

describe("ranking-summary slim headline & trend reuse", () => {
  it("runs without buildCompetitorBoard, competitor queries, top-100 JSONB, or duplicate trend loads and matches reference figures", async () => {
    seedKeywords();
    // Prior week (2026-08-27)
    addDay(
      1,
      "2026-08-27",
      [
        {
          rank: 6,
          domain: "www.own-site.de",
          url: "https://www.own-site.de/h",
          title: "Own",
        },
        {
          rank: 2,
          domain: "rival-a.de",
          url: "https://rival-a.de/h",
          title: "Rival",
        },
      ],
      { ownRank: 6, ownUrl: "https://www.own-site.de/h" },
    );
    addDay(
      2,
      "2026-08-27",
      [
        {
          rank: 10,
          domain: "own-site.de",
          url: "https://own-site.de/p",
          title: "Own",
        },
      ],
      { ownRank: 10, ownUrl: "https://own-site.de/p" },
    );
    // Current week (2026-09-03)
    addDay(
      1,
      "2026-09-03",
      [
        {
          rank: 3,
          domain: "www.own-site.de",
          url: "https://www.own-site.de/h",
          title: "Own",
        },
      ],
      { ownRank: 3, ownUrl: "https://www.own-site.de/h" },
    );
    addDay(
      2,
      "2026-09-03",
      [
        {
          rank: 7,
          domain: "own-site.de",
          url: "https://own-site.de/p",
          title: "Own",
        },
      ],
      { ownRank: 7, ownUrl: "https://own-site.de/p" },
    );

    const window = lastCompleteWeek(TODAY);
    const prior = previousWindow(window);

    // Reference computation using the original full board + separate trends.
    const refBoard = await competitorBoardService.buildCompetitorBoard(
      projectContext.projectId,
      projectContext.rootUrl,
      {
        startDate: window.startDate,
        endDate: window.endDate,
        compare: "previous",
      },
      { includeMatrix: false },
    );
    const refTrend = await trendService.getProjectSerpTrend(
      projectContext.projectId,
      "own-site.de",
      window.startDate,
      window.endDate,
    );
    const refTrendBefore = await trendService.getProjectSerpTrend(
      projectContext.projectId,
      "own-site.de",
      prior.startDate,
      prior.endDate,
    );
    const refOwn = refBoard.ranking.find((r) => r.own)!;
    const refAvgDelta = trendService.latestDayDeltas(
      refTrend,
      refTrendBefore,
    ).latestAvgPositionDelta;

    vi.clearAllMocks();

    const boardSpy = vi.spyOn(competitorBoardService, "buildCompetitorBoard");
    const getTrendSpy = vi.spyOn(trendService, "getProjectSerpTrend");
    const loadCarriedSpy = vi.spyOn(trendService, "loadCarriedPositions");

    let sentProps: RankingSummaryProps | null = null;
    const result = await runRankingSummaryForProject(projectContext, {
      today: TODAY,
      reserve: async () => true,
      release: async () => {},
      loadFirstThisWeek: async () => null,
      send: async (msg) => {
        sentProps = msg.props as RankingSummaryProps;
      },
    });

    expect(result).toEqual({ status: "sent" });
    expect(sentProps).not.toBeNull();

    // Zero heavy / duplicate calls:
    expect(boardSpy).not.toHaveBeenCalled();
    expect(getTrendSpy).not.toHaveBeenCalled();
    expect(loadCarriedSpy).toHaveBeenCalledTimes(1);
    expect(trackedCompetitorRepo.listByProject).not.toHaveBeenCalled();
    expect(
      serpRankingRepo.listDateItemsAndFeatureItemsBySerpKeywordIdsInRange,
    ).not.toHaveBeenCalled();
    expect(
      serpRankingRepo.listDateItemsBySerpKeywordIdsInRange,
    ).not.toHaveBeenCalled();
    expect(serpRankingRepo.listItemsByUnitDates).not.toHaveBeenCalled();

    // Exact parity on all four headline figures:
    expect(sentProps!.serp.visibility).toBe(refOwn.visibility);
    expect(sentProps!.serp.visibilityDelta).toBe(refOwn.visibilityDelta);
    expect(sentProps!.serp.avgPosition).toBe(refTrend.at(-1)!.avgPosition);
    expect(sentProps!.serp.avgPositionDelta).toBe(refAvgDelta);

    boardSpy.mockRestore();
    getTrendSpy.mockRestore();
    loadCarriedSpy.mockRestore();
  });

  it("returns visibilityDelta: null when before.rankedCount === 0", async () => {
    seedKeywords();
    // Prior week: complete list, own domain unranked on both keywords.
    addDay(1, "2026-08-27", [], { ownRank: null, ownUrl: null });
    addDay(2, "2026-08-27", [], { ownRank: null, ownUrl: null });
    // Current week: own domain ranks.
    addDay(
      1,
      "2026-09-03",
      [
        {
          rank: 4,
          domain: "own-site.de",
          url: "https://own-site.de/h",
          title: "Own",
        },
      ],
      { ownRank: 4, ownUrl: "https://own-site.de/h" },
    );
    addDay(2, "2026-09-03", [], { ownRank: null, ownUrl: null });

    const window = lastCompleteWeek(TODAY);
    const headline = await loadWeekHeadline(
      projectContext.projectId,
      projectContext.rootUrl,
      window,
    );

    expect(headline.visibility).toBeGreaterThan(0);
    expect(headline.visibilityDelta).toBeNull();
    expect(headline.avgPosition).toBe(4);
    expect(headline.avgPositionDelta).toBeNull();
  });

  it("returns null visibility and visibilityDelta when no measurements exist", async () => {
    seedKeywords();
    const window = lastCompleteWeek(TODAY);
    const headline = await loadWeekHeadline(
      projectContext.projectId,
      projectContext.rootUrl,
      window,
    );

    expect(headline).toEqual({
      visibility: null,
      visibilityDelta: null,
      avgPosition: null,
      avgPositionDelta: null,
    });
  });

  it("preserves exact-domain parity on a subdomain-on-short-list day (diverging from trend's currentDay)", async () => {
    seedKeywords();
    // Prior week (2026-08-27): complete exact-domain day.
    addDay(
      1,
      "2026-08-27",
      [
        {
          rank: 6,
          domain: "own-site.de",
          url: "https://own-site.de/h",
          title: "Own",
        },
      ],
      { ownRank: 6, ownUrl: "https://own-site.de/h" },
    );
    addDay(
      2,
      "2026-08-27",
      [
        {
          rank: 8,
          domain: "own-site.de",
          url: "https://own-site.de/p",
          title: "Own",
        },
      ],
      { ownRank: 8, ownUrl: "https://own-site.de/p" },
    );

    // Current week day 1 (2026-09-02): complete exact-domain day (ranks 4 and 8).
    addDay(
      1,
      "2026-09-02",
      [
        {
          rank: 4,
          domain: "own-site.de",
          url: "https://own-site.de/h",
          title: "Own",
        },
      ],
      { ownRank: 4, ownUrl: "https://own-site.de/h" },
    );
    addDay(
      2,
      "2026-09-02",
      [
        {
          rank: 8,
          domain: "own-site.de",
          url: "https://own-site.de/p",
          title: "Own",
        },
      ],
      { ownRank: 8, ownUrl: "https://own-site.de/p" },
    );

    // Current week day 2 (2026-09-05): SHORT list (depth 10 of 100) where
    // kw_1 hits ONLY subdomain blog.own-site.de at rank 2 (exact own-site.de
    // absent -> unknown for competitor-board visibility, but valid hit for
    // subdomain-inclusive SERP trend!).
    addDay(
      1,
      "2026-09-05",
      [
        {
          rank: 2,
          domain: "blog.own-site.de",
          url: "https://blog.own-site.de/h",
          title: "Blog",
        },
      ],
      {
        ownRank: 2,
        ownUrl: "https://blog.own-site.de/h",
        resultCount: 10,
        seResultsCount: 1000,
        measurement: {
          status: "partial",
          depthRequested: 100,
          depthFetched: 10,
        },
      },
    );
    addDay(
      2,
      "2026-09-05",
      [
        {
          rank: 6,
          domain: "own-site.de",
          url: "https://own-site.de/p",
          title: "Own",
        },
      ],
      { ownRank: 6, ownUrl: "https://own-site.de/p" },
    );

    const window = lastCompleteWeek(TODAY);
    const prior = previousWindow(window);

    // Reference from full buildCompetitorBoard + getProjectSerpTrend:
    const refBoard = await competitorBoardService.buildCompetitorBoard(
      projectContext.projectId,
      projectContext.rootUrl,
      {
        startDate: window.startDate,
        endDate: window.endDate,
        compare: "previous",
      },
      { includeMatrix: false },
    );
    const refTrend = await trendService.getProjectSerpTrend(
      projectContext.projectId,
      "own-site.de",
      window.startDate,
      window.endDate,
    );
    const refTrendBefore = await trendService.getProjectSerpTrend(
      projectContext.projectId,
      "own-site.de",
      prior.startDate,
      prior.endDate,
    );
    const refOwn = refBoard.ranking.find((r) => r.own)!;

    // Sanity check: board's asOf skipped 2026-09-05 and chose 2026-09-02, while
    // trend accepted 2026-09-05 (avgPosition = (2 + 6) / 2 = 4).
    expect(refBoard.meta.asOf).toBe("2026-09-02");
    expect(refTrend.at(-1)!.date).toBe("2026-09-05");
    expect(refTrend.at(-1)!.avgPosition).toBe(4);

    vi.clearAllMocks();

    const headline = await loadWeekHeadline(
      projectContext.projectId,
      projectContext.rootUrl,
      window,
    );

    // Exact parity with both board visibility (as of 2026-09-02) and trend avgPosition (as of 2026-09-05)!
    expect(headline.visibility).toBe(refOwn.visibility);
    expect(headline.visibilityDelta).toBe(refOwn.visibilityDelta);
    expect(headline.avgPosition).toBe(4);
    expect(headline.avgPositionDelta).toBe(
      trendService.latestDayDeltas(refTrend, refTrendBefore)
        .latestAvgPositionDelta,
    );

    // listItemsByUnitDates was called ONLY for the single subdomain-hit (unit, day).
    expect(serpRankingRepo.listItemsByUnitDates).toHaveBeenCalledTimes(1);
    expect(serpRankingRepo.listItemsByUnitDates).toHaveBeenCalledWith(
      [{ serpKeywordId: 1, date: "2026-09-05" }],
      projectContext.projectId,
    );
    expect(trackedCompetitorRepo.listByProject).not.toHaveBeenCalled();
  });
});
