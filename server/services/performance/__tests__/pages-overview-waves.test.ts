/* eslint-disable import/first -- Vitest hoisted mocks must be declared before importing modules under test. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PageRow } from "#server/repositories/page.repo";
import type { ProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";

const PROJECT_ID = 77;
const PROJECT_CUID = "proj_pages_overview_waves";
const USER_ID = "user_1";
const FIXED_NOW = new Date("2026-08-26T12:00:00.000Z");

const FILTERS: ProjectPerformanceRequestFilters = {
  startDate: "2026-07-29",
  endDate: "2026-08-26",
  country: "all",
  compare: "previous",
  brand: "all",
};

const mocks = vi.hoisted(() => ({
  requireProjectAccess: vi.fn(),
  pageListByProjectId: vi.fn(),
  pageListUrlsMatchingRule: vi.fn(),
  pageListRuleFlaggedUrls: vi.fn(),
  gscPropertyFindByProjectIds: vi.fn(),
  recommendationRunFindByProject: vi.fn(),
  loadSitemapCoverage: vi.fn(),
  gscDailyPageAggregatedByDateRange: vi.fn(),
  pageInspectionListLatestVerdicts: vi.fn(),
  cwvListLatestVitals: vi.fn(),
}));

vi.mock("#server/services/projects/access", () => ({
  requireProjectAccess: mocks.requireProjectAccess,
}));
vi.mock("#server/repositories/page.repo", () => ({
  listByProjectId: mocks.pageListByProjectId,
  listUrlsMatchingRule: mocks.pageListUrlsMatchingRule,
  listRuleFlaggedUrls: mocks.pageListRuleFlaggedUrls,
}));
vi.mock("#server/repositories/gsc-property.repo", () => ({
  findByProjectIds: mocks.gscPropertyFindByProjectIds,
}));
vi.mock("#server/repositories/recommendation-run.repo", () => ({
  findByProject: mocks.recommendationRunFindByProject,
}));
vi.mock("#server/services/pages/sitemap-coverage", () => ({
  loadSitemapCoverage: mocks.loadSitemapCoverage,
}));
vi.mock("#server/repositories/gsc-daily-page.repo", () => ({
  aggregatedPagesByDateRange: mocks.gscDailyPageAggregatedByDateRange,
}));
vi.mock("#server/repositories/page-inspection-event.repo", () => ({
  listLatestVerdictsForProject: mocks.pageInspectionListLatestVerdicts,
}));
vi.mock("#server/repositories/cwv-run.repo", () => ({
  listLatestVitalsByProjectId: mocks.cwvListLatestVitals,
}));

import { getProjectPagesTechnicalOverview } from "#server/services/performance/pages-list";

function makePage(
  id: number,
  url: string,
  overrides: Partial<PageRow> = {},
): PageRow {
  return {
    id,
    cuid: `page_${id}`,
    projectId: PROJECT_ID,
    url,
    title: `Title ${id}`,
    canonicalUrl: null,
    statusCode: 200,
    finalStatusCode: 200,
    finalUrl: null,
    redirectCount: 0,
    xRobotsTag: null,
    metaRobots: null,
    robotsBlocked: false,
    firstSeenDate: "2026-07-01",
    lastSeenDate: "2026-08-26",
    lastStatusCheckAt: new Date("2026-08-25T10:00:00.000Z"),
    signalsCheckedAt: null,
    metaDescription: null,
    h1Count: null,
    h1Texts: null,
    headingSequence: null,
    wordCount: null,
    contentHash: null,
    imageCount: null,
    imagesMissingAlt: null,
    canonicalHeader: null,
    internalLinkCount: null,
    externalLinkCount: null,
    htmlTruncated: null,
    responseTimeMs: null,
    contentType: null,
    contentBytes: null,
    createdAt: new Date("2026-07-01T00:00:00.000Z"),
    updatedAt: new Date("2026-08-26T00:00:00.000Z"),
    ...overrides,
  };
}

function wireStandardFixture() {
  mocks.requireProjectAccess.mockResolvedValue({
    id: PROJECT_ID,
    cuid: PROJECT_CUID,
    rootUrl: "https://example.com",
  });

  const pageRows: PageRow[] = [
    makePage(1, "https://example.com/guide", { statusCode: 200 }),
    // Trailing-slash redirect variant of /guide — merged into one row preferring 200.
    makePage(2, "https://example.com/guide/", { statusCode: 301 }),
    makePage(3, "https://example.com/overlap", {
      statusCode: 200,
      metaRobots: "noindex",
      canonicalUrl: "https://example.com/guide",
    }),
    makePage(4, "https://example.com/missing", { statusCode: 404 }),
  ];

  mocks.pageListByProjectId.mockResolvedValue(pageRows);
  mocks.gscPropertyFindByProjectIds.mockResolvedValue([{ id: 10 }, { id: 11 }]);
  mocks.recommendationRunFindByProject.mockResolvedValue({
    projectId: PROJECT_ID,
    windowStart: "2026-07-29",
    windowEnd: "2026-08-26",
    computedAt: FIXED_NOW,
  });

  mocks.loadSitemapCoverage.mockResolvedValue({
    liveSitemapUrls: new Set(["https://example.com/guide"]),
    stateOf: (page: { url: string }) =>
      page.url === "https://example.com/guide"
        ? "listed"
        : page.url === "https://example.com/guide/"
          ? "redirect-target-listed"
          : "missing",
  });

  mocks.gscDailyPageAggregatedByDateRange.mockResolvedValue([
    {
      pageId: 1,
      pageUrl: "https://example.com/guide",
      clicks: 120,
      impressions: 1200,
      position: 3.1,
      recentWeightedPositionTotal: 300,
      recentWeightTotal: 100,
      previousWeightedPositionTotal: 350,
      previousWeightTotal: 100,
    },
    {
      pageId: 3,
      pageUrl: "https://example.com/overlap",
      clicks: 18,
      impressions: 200,
      position: 7.4,
      recentWeightedPositionTotal: 740,
      recentWeightTotal: 100,
      previousWeightedPositionTotal: 740,
      previousWeightTotal: 100,
    },
  ]);

  mocks.pageListRuleFlaggedUrls.mockResolvedValue({
    noindex: ["https://example.com/overlap"],
    canonicalElsewhere: ["https://example.com/overlap"],
  });

  mocks.pageInspectionListLatestVerdicts.mockResolvedValue([
    {
      pageId: 1,
      verdict: "PASS",
      capturedAt: new Date("2026-08-24T08:00:00.000Z"),
    },
    {
      pageId: 2,
      verdict: "NEUTRAL",
      capturedAt: new Date("2026-08-25T08:00:00.000Z"),
    },
  ]);

  mocks.cwvListLatestVitals.mockResolvedValue([
    {
      pageId: 1,
      lcp: 2.0,
      inp: null,
      cls: 0.04,
      capturedAt: new Date("2026-08-25T10:00:00.000Z"),
    },
    {
      pageId: 3,
      lcp: 4.5,
      inp: null,
      cls: 0.05,
      capturedAt: new Date("2026-08-25T10:00:00.000Z"),
    },
  ]);
}

describe("getProjectPagesTechnicalOverview wave collapse & deduplication", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    wireStandardFixture();
  });

  it("collapses 9 sequential waves to 5, deduplicates findByProjectIds (2->1) and rule-flag scans (2->1), keeps peak hypertables <= 2, and preserves exact DTO", async () => {
    type QueryPool = "gate" | "standard" | "hypertable";
    type PendingCall = {
      name: string;
      pool: QueryPool;
      release: () => void;
    };

    const pending: PendingCall[] = [];
    let inFlightHypertable = 0;
    let inFlightTotal = 0;
    let maxHypertable = 0;
    let maxTotal = 0;
    const waves: Array<Array<{ name: string; pool: QueryPool }>> = [];

    const instrument = <T extends (...args: never[]) => Promise<unknown>>(
      mockFn: ReturnType<typeof vi.fn>,
      name: string,
      pool: QueryPool,
    ) => {
      const impl = mockFn.getMockImplementation() as T;
      mockFn.mockImplementation((...args: Parameters<T>) => {
        inFlightTotal += 1;
        if (pool === "hypertable") inFlightHypertable += 1;
        maxTotal = Math.max(maxTotal, inFlightTotal);
        maxHypertable = Math.max(maxHypertable, inFlightHypertable);

        return new Promise((resolve, reject) => {
          pending.push({
            name,
            pool,
            release: () => {
              Promise.resolve()
                .then(() => impl(...args))
                .then(
                  (value) => {
                    inFlightTotal -= 1;
                    if (pool === "hypertable") inFlightHypertable -= 1;
                    resolve(value);
                  },
                  (err) => {
                    inFlightTotal -= 1;
                    if (pool === "hypertable") inFlightHypertable -= 1;
                    reject(err);
                  },
                );
            },
          });
        });
      });
    };

    instrument(mocks.requireProjectAccess, "requireProjectAccess", "gate");
    instrument(mocks.pageListByProjectId, "pageListByProjectId", "standard");
    instrument(
      mocks.gscPropertyFindByProjectIds,
      "gscPropertyFindByProjectIds",
      "standard",
    );
    instrument(
      mocks.recommendationRunFindByProject,
      "recommendationRunFindByProject",
      "standard",
    );
    // All 5 post-pages reads hit 7-day hypertables:
    instrument(mocks.loadSitemapCoverage, "loadSitemapCoverage", "hypertable");
    instrument(
      mocks.gscDailyPageAggregatedByDateRange,
      "aggregatedPagesByDateRange",
      "hypertable",
    );
    instrument(
      mocks.pageListRuleFlaggedUrls,
      "listRuleFlaggedUrls",
      "hypertable",
    );
    instrument(
      mocks.pageInspectionListLatestVerdicts,
      "listLatestVerdictsForProject",
      "hypertable",
    );
    instrument(
      mocks.cwvListLatestVitals,
      "listLatestVitalsByProjectId",
      "hypertable",
    );

    const promise = getProjectPagesTechnicalOverview(
      USER_ID,
      PROJECT_CUID,
      FILTERS,
      FIXED_NOW,
    );

    const flushMicrotasks = async () => {
      for (let i = 0; i < 10; i++) {
        await Promise.resolve();
      }
    };

    let finished = false;
    void promise.finally(() => {
      finished = true;
    });

    while (!finished) {
      await flushMicrotasks();
      if (pending.length === 0) break;
      const batch = pending.splice(0, pending.length);
      waves.push(batch.map(({ name, pool }) => ({ name, pool })));
      for (const item of batch) {
        item.release();
      }
    }

    const result = await promise;

    // Deduplicated reads:
    expect(mocks.gscPropertyFindByProjectIds).toHaveBeenCalledTimes(1);
    expect(mocks.pageListRuleFlaggedUrls).toHaveBeenCalledTimes(1);
    expect(mocks.pageListRuleFlaggedUrls).toHaveBeenCalledWith(
      PROJECT_ID,
      [10, 11],
      { startDate: "2026-07-29", endDate: "2026-08-26" },
    );
    expect(mocks.pageListUrlsMatchingRule).not.toHaveBeenCalled();

    // 5 total waves (4 post-auth waves) with <= 2 concurrent hypertables:
    expect(waves).toHaveLength(5);
    expect(maxHypertable).toBe(2);
    expect(maxTotal).toBe(3);

    expect(waves.map((w) => w.map((q) => q.name))).toEqual([
      ["requireProjectAccess"],
      [
        "pageListByProjectId",
        "gscPropertyFindByProjectIds",
        "recommendationRunFindByProject",
      ],
      ["loadSitemapCoverage", "aggregatedPagesByDateRange"],
      ["listRuleFlaggedUrls", "listLatestVerdictsForProject"],
      ["listLatestVitalsByProjectId"],
    ]);

    for (const wave of waves) {
      expect(
        wave.filter((q) => q.pool === "hypertable").length,
      ).toBeLessThanOrEqual(2);
    }

    // Exact DTO output preserved (including merged /guide + /guide/ and overlapping flags on /overlap):
    expect(result).toEqual({
      pages: [
        {
          id: "page_1",
          url: "https://example.com/guide",
          title: "Title 1",
          statusCode: 200,
          lifecycleState: "existing",
          cwvStatus: "good",
          inSitemap: true,
          sitemapState: "listed",
          googleVerdict: "NEUTRAL",
          googleInspectedAt: "2026-08-25T08:00:00.000Z",
          metaRobots: null,
          robotsBlocked: false,
          lastStatusCheckAt: "2026-08-25T10:00:00.000Z",
          // 120 own clicks + 18 attributed from /overlap whose canonicalUrl points to /guide.
          clicks: 138,
        },
        {
          id: "page_4",
          url: "https://example.com/missing",
          title: "Title 4",
          statusCode: 404,
          lifecycleState: "virtual",
          cwvStatus: null,
          inSitemap: false,
          sitemapState: "missing",
          googleVerdict: null,
          googleInspectedAt: null,
          metaRobots: null,
          robotsBlocked: false,
          lastStatusCheckAt: "2026-08-25T10:00:00.000Z",
          clicks: 0,
        },
        {
          id: "page_3",
          url: "https://example.com/overlap",
          title: "Title 3",
          statusCode: 200,
          lifecycleState: "existing",
          cwvStatus: "poor",
          inSitemap: false,
          sitemapState: "missing",
          googleVerdict: null,
          googleInspectedAt: null,
          metaRobots: "noindex",
          robotsBlocked: false,
          lastStatusCheckAt: "2026-08-25T10:00:00.000Z",
          clicks: 0,
          noindexWithClicks: true,
          canonicalElsewhereWithClicks: true,
        },
      ],
      summary: {
        existing: 2,
        pending: 0,
        redirected: 0,
        virtual: 1,
        httpStatusDistribution: {
          "2xx": 2,
          "3xx": 0,
          "4xx": 1,
          "5xx": 0,
          unknown: 0,
        },
      },
    });
  });

  it("skips GSC clicks and rule-flagged scans when no GSC property is connected", async () => {
    mocks.gscPropertyFindByProjectIds.mockResolvedValue([]);

    const result = await getProjectPagesTechnicalOverview(
      USER_ID,
      PROJECT_CUID,
      FILTERS,
      FIXED_NOW,
    );

    expect(mocks.gscPropertyFindByProjectIds).toHaveBeenCalledTimes(1);
    expect(mocks.gscDailyPageAggregatedByDateRange).not.toHaveBeenCalled();
    expect(mocks.pageListRuleFlaggedUrls).not.toHaveBeenCalled();
    expect(result.pages).toHaveLength(3);
    expect(result.pages.every((p) => p.clicks === 0)).toBe(true);
    expect(result.pages.every((p) => !p.noindexWithClicks)).toBe(true);
    expect(result.pages.every((p) => !p.canonicalElsewhereWithClicks)).toBe(
      true,
    );
  });
});
