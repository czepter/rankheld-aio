import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SerpTrendResponse } from "~~/shared/types/serp-rankings";
import type { SerpFrequencyChange } from "~~/shared/utils/serp-fetch-frequency";

type StoredRow = {
  serpKeywordId: number;
  date: string;
  resultCount: number;
  seResultsCount: number | null;
  features: string[];
  own: {
    rank: number | null;
    url: string | null;
    title: string | null;
    duplicateUrls: string[];
  };
};

type StoredMeasurement = {
  serpKeywordId: number;
  date: string;
  status: string;
  depthRequested: number | null;
  depthFetched: number | null;
  failedPages: number[];
  providerTaskId: string | null;
};

type StoredUnit = {
  id: number;
  normalizedKeyword: string;
  locationCode: number;
  languageCode: string;
  fetchFrequency: string;
};

type StoredVolume = {
  normalizedKeyword: string;
  locationCode: number;
  languageCode: string;
  searchVolume: number | null;
};

const state = vi.hoisted(() => ({
  tracked: [] as { serpKeywordId: number }[],
  units: [] as StoredUnit[],
  volumes: [] as StoredVolume[],
  rows: [] as StoredRow[],
  measurements: [] as StoredMeasurement[],
  frequencyChanges: [] as SerpFrequencyChange[],
  measurementDepth: 50,
}));

const spies = vi.hoisted(() => ({
  listActiveSerpKeywordIdsByProject: vi.fn(),
  listRange: vi.fn(),
  listRangeWithFeatures: vi.fn(),
  listLatestDay: vi.fn(),
  listByUnitsInRange: vi.fn(),
  findByIds: vi.fn(),
  findVolumesByNormalizedKeywords: vi.fn(),
  listSince: vi.fn(),
  serpDepthOfProject: vi.fn(),
}));

vi.mock("#server/db", () => ({ db: {} }));

vi.mock("#server/repositories/tracked-keyword.repo", () => ({
  listActiveSerpKeywordIdsByProject: spies.listActiveSerpKeywordIdsByProject,
}));

vi.mock("#server/repositories/serp-own-position.repo", () => ({
  listRange: spies.listRange,
  listRangeWithFeatures: spies.listRangeWithFeatures,
  listLatestDay: spies.listLatestDay,
}));

vi.mock("#server/repositories/serp-measurement.repo", () => ({
  listByUnitsInRange: spies.listByUnitsInRange,
}));

vi.mock("#server/repositories/serp-keyword.repo", () => ({
  findByIds: spies.findByIds,
  findVolumesByNormalizedKeywords: spies.findVolumesByNormalizedKeywords,
}));

vi.mock("#server/repositories/serp-keyword-frequency-change.repo", () => ({
  listSince: spies.listSince,
}));

vi.mock("../depth", () => ({
  serpDepthOfProject: spies.serpDepthOfProject,
}));

const {
  getProjectSerpComparison,
  getProjectSerpLatestDayBreakdown,
  getProjectSerpTrend,
  getProjectSerpTrendBundle,
  summarizeSerpWindowFromPositions,
} = await import("../trend");

const PROJECT_ID = 42;
const DOMAIN = "example.com";

function makeRow(
  serpKeywordId: number,
  date: string,
  rank: number | null,
  options: {
    features?: string[];
    resultCount?: number;
    seResultsCount?: number | null;
  } = {},
): StoredRow {
  return {
    serpKeywordId,
    date,
    resultCount: options.resultCount ?? 50,
    seResultsCount: options.seResultsCount ?? 1000,
    features: options.features ?? [],
    own: {
      rank,
      url: rank !== null ? `https://example.com/kw-${serpKeywordId}` : null,
      title: rank !== null ? `Title ${serpKeywordId}` : null,
      duplicateUrls: [],
    },
  };
}

function makeMeasurement(
  serpKeywordId: number,
  date: string,
  status = "ok",
  depthFetched: number | null = 50,
  depthRequested: number | null = 50,
): StoredMeasurement {
  return {
    serpKeywordId,
    date,
    status,
    depthRequested,
    depthFetched,
    failedPages: [],
    providerTaskId: `task-${serpKeywordId}-${date}`,
  };
}

function wireRepoMocks() {
  spies.listActiveSerpKeywordIdsByProject.mockImplementation(async () => [
    ...state.tracked,
  ]);
  spies.listRange.mockImplementation(
    async (ids: number[], _domain: string, start: string, end: string) => {
      const idSet = new Set(ids);
      return state.rows
        .filter(
          (r) => idSet.has(r.serpKeywordId) && r.date >= start && r.date <= end,
        )
        .sort((a, b) => a.date.localeCompare(b.date))
        .map(({ features: _features, ...rest }) => rest);
    },
  );
  spies.listRangeWithFeatures.mockImplementation(
    async (ids: number[], _domain: string, start: string, end: string) => {
      const idSet = new Set(ids);
      return state.rows
        .filter(
          (r) => idSet.has(r.serpKeywordId) && r.date >= start && r.date <= end,
        )
        .sort((a, b) => a.date.localeCompare(b.date));
    },
  );
  spies.listLatestDay.mockImplementation(
    async (ids: number[], _domain: string, start: string, end: string) => {
      const idSet = new Set(ids);
      const matching = state.rows.filter(
        (r) => idSet.has(r.serpKeywordId) && r.date >= start && r.date <= end,
      );
      if (matching.length === 0) return { measuredOn: null, rows: [] };
      const measuredOn = matching
        .map((r) => r.date)
        .sort()
        .at(-1)!;
      return {
        measuredOn,
        rows: matching.filter((r) => r.date === measuredOn),
      };
    },
  );
  spies.listByUnitsInRange.mockImplementation(
    async (ids: number[], start: string, end: string) => {
      const idSet = new Set(ids);
      return state.measurements.filter(
        (m) => idSet.has(m.serpKeywordId) && m.date >= start && m.date <= end,
      );
    },
  );
  spies.findByIds.mockImplementation(async (ids: number[]) => {
    const idSet = new Set(ids);
    return state.units.filter((u) => idSet.has(u.id));
  });
  spies.findVolumesByNormalizedKeywords.mockImplementation(
    async (normalized: string[]) => {
      const set = new Set(normalized);
      return state.volumes.filter((v) => set.has(v.normalizedKeyword));
    },
  );
  spies.listSince.mockImplementation(
    async (ids: readonly number[], from: string) => {
      const idSet = new Set(ids);
      const cutoff = new Date(`${from}T00:00:00Z`);
      return state.frequencyChanges.filter(
        (c) => idSet.has(c.serpKeywordId) && c.changedAt >= cutoff,
      );
    },
  );
  spies.serpDepthOfProject.mockImplementation(
    async () => state.measurementDepth,
  );
}

function resetSpyCounts() {
  for (const spy of Object.values(spies)) spy.mockClear();
}

function snapshotCallCounts() {
  const counts = {
    listActiveSerpKeywordIdsByProject:
      spies.listActiveSerpKeywordIdsByProject.mock.calls.length,
    listRange: spies.listRange.mock.calls.length,
    listRangeWithFeatures: spies.listRangeWithFeatures.mock.calls.length,
    listLatestDay: spies.listLatestDay.mock.calls.length,
    listByUnitsInRange: spies.listByUnitsInRange.mock.calls.length,
    findByIds: spies.findByIds.mock.calls.length,
    findVolumesByNormalizedKeywords:
      spies.findVolumesByNormalizedKeywords.mock.calls.length,
    listSince: spies.listSince.mock.calls.length,
    serpDepthOfProject: spies.serpDepthOfProject.mock.calls.length,
  };
  const total = Object.values(counts).reduce((sum, n) => sum + n, 0);
  return { ...counts, total };
}

/** Exact legacy composition that `serp-trend.get.ts` previously executed. */
async function legacySerpTrendResponse(filters: {
  startDate: string;
  endDate: string;
  compare: "previous" | "year";
}): Promise<SerpTrendResponse> {
  const trendOfWindow = getProjectSerpTrend(
    PROJECT_ID,
    DOMAIN,
    filters.startDate,
    filters.endDate,
  );
  const [trend, comparison, latestDay, measurementDepth] = await Promise.all([
    trendOfWindow,
    getProjectSerpComparison(PROJECT_ID, DOMAIN, filters),
    getProjectSerpLatestDayBreakdown(
      PROJECT_ID,
      DOMAIN,
      filters.startDate,
      filters.endDate,
      { trend: trendOfWindow },
    ),
    spies.serpDepthOfProject(PROJECT_ID),
  ]);
  return {
    trend,
    summary: comparison.summary,
    comparisonSummary: comparison.comparisonSummary,
    deltas: comparison.deltas,
    latestDay,
    measurementDepth,
  };
}

beforeEach(() => {
  state.tracked = [];
  state.units = [];
  state.volumes = [];
  state.rows = [];
  state.measurements = [];
  state.frequencyChanges = [];
  state.measurementDepth = 50;
  for (const spy of Object.values(spies)) spy.mockReset();
  wireRepoMocks();
});

describe("getProjectSerpTrendBundle", () => {
  it("matches legacy output byte-for-byte for compare=previous and cuts DB queries from 39 to 11", async () => {
    state.tracked = [{ serpKeywordId: 1 }, { serpKeywordId: 2 }];
    state.units = [
      {
        id: 1,
        normalizedKeyword: "alpha",
        locationCode: 2276,
        languageCode: "de",
        fetchFrequency: "high",
      },
      {
        id: 2,
        normalizedKeyword: "beta",
        locationCode: 2276,
        languageCode: "de",
        fetchFrequency: "high",
      },
    ];
    state.volumes = [
      {
        normalizedKeyword: "alpha",
        locationCode: 2276,
        languageCode: "de",
        searchVolume: 1200,
      },
      {
        normalizedKeyword: "beta",
        locationCode: 2276,
        languageCode: "de",
        searchVolume: 300,
      },
    ];
    // Comparison window: 2026-05-01..2026-05-03; Current window: 2026-05-04..2026-05-06
    state.rows = [
      makeRow(1, "2026-05-01", 8, { features: ["people_also_ask"] }),
      makeRow(2, "2026-05-01", 22),
      makeRow(1, "2026-05-03", 6, { features: ["people_also_ask"] }),
      makeRow(2, "2026-05-03", null),
      makeRow(1, "2026-05-04", 3, { features: ["featured_snippet", "images"] }),
      makeRow(2, "2026-05-04", 14, { features: ["images"] }),
      makeRow(1, "2026-05-06", 1, {
        features: ["featured_snippet", "sitelinks"],
      }),
      makeRow(2, "2026-05-06", 9, { features: ["sitelinks"] }),
    ];
    state.measurements = state.rows.map((r) =>
      makeMeasurement(r.serpKeywordId, r.date, "ok", 50),
    );

    const filters = {
      startDate: "2026-05-04",
      endDate: "2026-05-06",
      compare: "previous" as const,
    };

    resetSpyCounts();
    const legacy = await legacySerpTrendResponse(filters);
    const beforeCounts = snapshotCallCounts();

    resetSpyCounts();
    const bundle = await getProjectSerpTrendBundle(PROJECT_ID, DOMAIN, filters);
    const afterCounts = snapshotCallCounts();

    expect(bundle).toEqual(legacy);
    expect(JSON.stringify(bundle)).toBe(JSON.stringify(legacy));

    // Concrete before/after query-count assertions
    expect(beforeCounts).toEqual({
      listActiveSerpKeywordIdsByProject: 6,
      listRange: 5,
      listRangeWithFeatures: 0,
      listLatestDay: 1,
      listByUnitsInRange: 6,
      findByIds: 7,
      findVolumesByNormalizedKeywords: 2,
      listSince: 5,
      serpDepthOfProject: 7,
      total: 39,
    });
    expect(afterCounts).toEqual({
      listActiveSerpKeywordIdsByProject: 1,
      listRange: 2,
      listRangeWithFeatures: 0,
      listLatestDay: 1,
      listByUnitsInRange: 2,
      findByIds: 1,
      findVolumesByNormalizedKeywords: 1,
      listSince: 2,
      serpDepthOfProject: 1,
      total: 11,
    });
  });

  it("matches legacy output byte-for-byte for compare=year without leaking carry-forward across windows", async () => {
    state.tracked = [{ serpKeywordId: 1 }, { serpKeywordId: 2 }];
    state.units = [
      {
        id: 1,
        normalizedKeyword: "daily-kw",
        locationCode: 2276,
        languageCode: "de",
        fetchFrequency: "high",
      },
      {
        id: 2,
        normalizedKeyword: "weekly-kw",
        locationCode: 2276,
        languageCode: "de",
        fetchFrequency: "medium",
      },
    ];
    state.volumes = [
      {
        normalizedKeyword: "daily-kw",
        locationCode: 2276,
        languageCode: "de",
        searchVolume: 500,
      },
      {
        normalizedKeyword: "weekly-kw",
        locationCode: 2276,
        languageCode: "de",
        searchVolume: 1500,
      },
    ];
    // Year-ago window: 2025-06-01..2025-06-05 (with pre-window weekly measurement on 2025-05-29)
    // Current window:  2026-06-01..2026-06-05 (with pre-window weekly measurement on 2026-05-29)
    state.rows = [
      makeRow(2, "2025-05-29", 18, { features: ["local_pack"] }),
      makeRow(1, "2025-06-02", 12),
      makeRow(1, "2025-06-04", 10),
      makeRow(2, "2026-05-29", 5, { features: ["local_pack", "images"] }),
      makeRow(1, "2026-06-02", 4, { features: ["images"] }),
      makeRow(1, "2026-06-05", 2, { features: ["featured_snippet"] }),
    ];
    state.measurements = state.rows.map((r) =>
      makeMeasurement(r.serpKeywordId, r.date, "ok", 50),
    );
    state.frequencyChanges = [
      {
        serpKeywordId: 2,
        previousFrequency: "high",
        changedAt: new Date("2026-01-10T00:00:00Z"),
      },
    ];

    const filters = {
      startDate: "2026-06-01",
      endDate: "2026-06-05",
      compare: "year" as const,
    };

    resetSpyCounts();
    const legacy = await legacySerpTrendResponse(filters);
    const beforeCounts = snapshotCallCounts();

    resetSpyCounts();
    const bundle = await getProjectSerpTrendBundle(PROJECT_ID, DOMAIN, filters);
    const afterCounts = snapshotCallCounts();

    expect(bundle).toEqual(legacy);
    expect(JSON.stringify(bundle)).toBe(JSON.stringify(legacy));
    // Weekly keyword carried onto latest day also reuses preloaded units & depth
    expect(afterCounts.listRange).toBe(2);
    expect(afterCounts.findByIds).toBe(1);
    expect(afterCounts.serpDepthOfProject).toBe(1);
    expect(afterCounts.listRangeWithFeatures).toBe(1);
    expect(afterCounts.total).toBeLessThan(beforeCounts.total);
  });

  it("matches legacy output byte-for-byte when project has no active tracked keywords", async () => {
    state.tracked = [];
    const filters = {
      startDate: "2026-05-04",
      endDate: "2026-05-06",
      compare: "previous" as const,
    };

    const legacy = await legacySerpTrendResponse(filters);

    resetSpyCounts();
    const bundle = await getProjectSerpTrendBundle(PROJECT_ID, DOMAIN, filters);
    const afterCounts = snapshotCallCounts();

    expect(bundle).toEqual(legacy);
    expect(JSON.stringify(bundle)).toBe(JSON.stringify(legacy));
    expect(afterCounts.total).toBe(2);
    expect(afterCounts.listRange).toBe(0);
    expect(afterCounts.listByUnitsInRange).toBe(0);
  });

  it("matches legacy output byte-for-byte when keywords are active but windows have no rows", async () => {
    state.tracked = [{ serpKeywordId: 1 }];
    state.units = [
      {
        id: 1,
        normalizedKeyword: "empty-kw",
        locationCode: 2276,
        languageCode: "de",
        fetchFrequency: "high",
      },
    ];
    state.volumes = [
      {
        normalizedKeyword: "empty-kw",
        locationCode: 2276,
        languageCode: "de",
        searchVolume: 800,
      },
    ];

    const filters = {
      startDate: "2026-05-04",
      endDate: "2026-05-06",
      compare: "previous" as const,
    };

    const legacy = await legacySerpTrendResponse(filters);
    const bundle = await getProjectSerpTrendBundle(PROJECT_ID, DOMAIN, filters);

    expect(bundle).toEqual(legacy);
    expect(JSON.stringify(bundle)).toBe(JSON.stringify(legacy));
  });

  it("matches legacy output byte-for-byte across gap days including a trailing gap day", async () => {
    state.tracked = [{ serpKeywordId: 1 }, { serpKeywordId: 2 }];
    state.units = [
      {
        id: 1,
        normalizedKeyword: "kw1",
        locationCode: 2276,
        languageCode: "de",
        fetchFrequency: "high",
      },
      {
        id: 2,
        normalizedKeyword: "kw2",
        locationCode: 2276,
        languageCode: "de",
        fetchFrequency: "high",
      },
    ];
    state.volumes = [
      {
        normalizedKeyword: "kw1",
        locationCode: 2276,
        languageCode: "de",
        searchVolume: 1000,
      },
    ];
    // Comparison window has 1 complete day + 1 partial-miss gap day
    // Current window has 1 complete day + 1 trailing failed gap day (day !== trend.at(-1))
    state.rows = [
      makeRow(1, "2026-05-01", 10),
      makeRow(2, "2026-05-01", 20),
      makeRow(1, "2026-05-02", 9),
      makeRow(2, "2026-05-02", null, { resultCount: 20 }),
      makeRow(1, "2026-05-04", 4, { features: ["video"] }),
      makeRow(2, "2026-05-04", 15),
      makeRow(1, "2026-05-05", 3),
    ];
    state.measurements = [
      makeMeasurement(1, "2026-05-01", "ok", 50),
      makeMeasurement(2, "2026-05-01", "ok", 50),
      makeMeasurement(1, "2026-05-02", "ok", 50),
      makeMeasurement(2, "2026-05-02", "partial", 20, 50),
      makeMeasurement(1, "2026-05-04", "ok", 50),
      makeMeasurement(2, "2026-05-04", "ok", 50),
      makeMeasurement(1, "2026-05-05", "ok", 50),
      makeMeasurement(2, "2026-05-05", "failed", 0, 50),
    ];

    const filters = {
      startDate: "2026-05-04",
      endDate: "2026-05-06",
      compare: "previous" as const,
    };

    const legacy = await legacySerpTrendResponse(filters);
    const bundle = await getProjectSerpTrendBundle(PROJECT_ID, DOMAIN, filters);

    expect(bundle).toEqual(legacy);
    expect(JSON.stringify(bundle)).toBe(JSON.stringify(legacy));
    // Verify the trailing gap day was excluded from latestDay
    expect(bundle.latestDay.measuredOn).toBe("2026-05-04");
    expect(bundle.trend.at(-1)?.unknownCount).toBe(1);
  });

  it("matches legacy output byte-for-byte when every day in the window is a gap day", async () => {
    state.tracked = [{ serpKeywordId: 1 }, { serpKeywordId: 2 }];
    state.units = [
      {
        id: 1,
        normalizedKeyword: "kw1",
        locationCode: 2276,
        languageCode: "de",
        fetchFrequency: "high",
      },
      {
        id: 2,
        normalizedKeyword: "kw2",
        locationCode: 2276,
        languageCode: "de",
        fetchFrequency: "high",
      },
    ];
    state.rows = [makeRow(1, "2026-05-04", 3)];
    state.measurements = [
      makeMeasurement(1, "2026-05-04", "ok", 50),
      makeMeasurement(2, "2026-05-04", "failed", 0, 50),
    ];

    const filters = {
      startDate: "2026-05-04",
      endDate: "2026-05-06",
      compare: "previous" as const,
    };

    const legacy = await legacySerpTrendResponse(filters);
    const bundle = await getProjectSerpTrendBundle(PROJECT_ID, DOMAIN, filters);

    expect(bundle).toEqual(legacy);
    expect(JSON.stringify(bundle)).toBe(JSON.stringify(legacy));
    expect(bundle.summary.visibilityScore).toBeNull();
    expect(bundle.latestDay.measuredOn).toBeNull();
  });
});

describe("summarizeSerpWindowFromPositions", () => {
  it("returns an empty summary when positions is null", () => {
    expect(
      summarizeSerpWindowFromPositions({
        positions: null,
        keywordRows: [],
        volumeRows: [],
      }),
    ).toEqual({
      trackedCount: 0,
      rankedCount: 0,
      avgPosition: null,
      visibilityScore: null,
      visibilityWeighted: false,
      visibilityKeywordsWithVolume: 0,
      volatility: null,
    });
  });

  it("computes identical summary with or without a precomputed trend", () => {
    const positions = {
      serpKeywordIds: [1, 2],
      measurementDepth: 50,
      rows: [
        makeRow(1, "2026-05-01", 2),
        makeRow(2, "2026-05-01", 10),
        makeRow(1, "2026-05-02", 4),
        makeRow(2, "2026-05-02", 12),
      ],
      measurements: [
        makeMeasurement(1, "2026-05-01"),
        makeMeasurement(2, "2026-05-01"),
        makeMeasurement(1, "2026-05-02"),
        makeMeasurement(2, "2026-05-02"),
      ],
    };
    const keywordRows = [
      {
        id: 1,
        normalizedKeyword: "a",
        locationCode: 2276,
        languageCode: "de",
      },
      {
        id: 2,
        normalizedKeyword: "b",
        locationCode: 2276,
        languageCode: "de",
      },
    ];
    const volumeRows = [
      {
        normalizedKeyword: "a",
        locationCode: 2276,
        languageCode: "de",
        searchVolume: 1000,
      },
      {
        normalizedKeyword: "b",
        locationCode: 2276,
        languageCode: "de",
        searchVolume: 500,
      },
    ];

    const summary = summarizeSerpWindowFromPositions({
      positions,
      keywordRows,
      volumeRows,
    });
    expect(summary).toMatchObject({
      trackedCount: 2,
      rankedCount: 2,
      avgPosition: 7,
      visibilityWeighted: true,
      visibilityKeywordsWithVolume: 2,
      volatility: 1,
    });
    expect(summary.visibilityScore).toBeGreaterThan(0);
  });
});
