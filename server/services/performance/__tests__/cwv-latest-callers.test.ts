/* eslint-disable import/first -- Vitest hoisted mocks must be declared before importing modules under test. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  CwvRunRow,
  LatestLcpRow,
  LatestVitalsRow,
} from "#server/repositories/cwv-run.repo";

const FIXED_NOW = new Date("2026-08-26T12:00:00.000Z");
const LOOKBACK_FLOOR = new Date("2026-05-28T00:00:00.000Z");

type PageFixture = {
  id: number;
  cuid: string;
  url: string;
  title: string | null;
  canonicalUrl: string | null;
  statusCode: number | null;
  metaRobots: string | null;
  robotsBlocked: boolean | null;
  lastStatusCheckAt: Date | null;
};

const state = vi.hoisted(() => ({
  rawRuns: [] as CwvRunRow[],
  pages: [] as PageFixture[],
}));

/**
 * In-memory reference SQL semantics matching `cwv-run.repo.ts`:
 * - project_id = projectId
 * - device = 'mobile'
 * - captured_at >= 90-day floor
 * - error_message IS NULL
 * - hideLabInp (inp forced to null)
 */
function filterRecentSuccessfulMobile(
  projectId: number,
  runs: CwvRunRow[],
): CwvRunRow[] {
  return runs
    .filter(
      (r) =>
        r.projectId === projectId &&
        r.device === "mobile" &&
        r.capturedAt.getTime() >= LOOKBACK_FLOOR.getTime() &&
        r.errorMessage === null,
    )
    .sort((a, b) => b.capturedAt.getTime() - a.capturedAt.getTime())
    .map((r) => ({ ...r, inp: null }));
}

function evalDistinctOnLatestVitals(
  projectId: number,
  runs: CwvRunRow[],
): LatestVitalsRow[] {
  const seen = new Set<number>();
  const out: LatestVitalsRow[] = [];
  const filtered = filterRecentSuccessfulMobile(projectId, runs).sort(
    (a, b) =>
      a.pageId - b.pageId || b.capturedAt.getTime() - a.capturedAt.getTime(),
  );
  for (const r of filtered) {
    if (seen.has(r.pageId)) continue;
    seen.add(r.pageId);
    out.push({
      pageId: r.pageId,
      lcp: r.lcp,
      inp: r.inp,
      cls: r.cls,
      capturedAt: r.capturedAt,
    });
  }
  return out;
}

function evalRowNumberLatestTwoLcp(
  projectId: number,
  runs: CwvRunRow[],
): LatestLcpRow[] {
  const counts = new Map<number, number>();
  const out: LatestLcpRow[] = [];
  const filtered = filterRecentSuccessfulMobile(projectId, runs).sort(
    (a, b) =>
      a.pageId - b.pageId || b.capturedAt.getTime() - a.capturedAt.getTime(),
  );
  for (const r of filtered) {
    const count = counts.get(r.pageId) ?? 0;
    if (count >= 2) continue;
    counts.set(r.pageId, count + 1);
    out.push({
      pageId: r.pageId,
      lcp: r.lcp,
      capturedAt: r.capturedAt,
    });
  }
  return out;
}

const cwvRunRepoMocks = vi.hoisted(() => ({
  listByProjectIdOrderedByCapturedAtDesc: vi.fn(),
  listLatestVitalsByProjectId: vi.fn(),
  listLatestTwoLcpByProjectId: vi.fn(),
}));

vi.mock("#server/repositories/cwv-run.repo", () => cwvRunRepoMocks);

vi.mock("#server/repositories/page.repo", () => ({
  listByProjectId: vi.fn(async () => state.pages),
  findByProjectAndIdentifiers: vi.fn(
    async (_projectId: number, pageIds: number[], pageUrls: string[]) =>
      state.pages.filter(
        (p) => pageIds.includes(p.id) || pageUrls.includes(p.url),
      ),
  ),
  listRuleFlaggedUrls: vi.fn(async () => ({
    noindex: [],
    canonicalElsewhere: [],
  })),
  findLiveSitemapMembershipUrlSet: vi.fn(async () => new Set<string>()),
}));

vi.mock("#server/repositories/gsc-property.repo", () => ({
  findByProjectIds: vi.fn(async () => []),
}));

vi.mock("#server/repositories/gsc-daily-page.repo", () => ({
  aggregatedPagesByDateRange: vi.fn(async () => []),
  distinctPagesBefore: vi.fn(async () => []),
}));

vi.mock("#server/repositories/page-inspection-event.repo", () => ({
  listLatestVerdictsForProject: vi.fn(async () => []),
}));

vi.mock("#server/repositories/recommendation-run.repo", () => ({
  findByProject: vi.fn(async () => null),
}));

vi.mock("#server/repositories/onpage-daily.repo", () => ({
  upsertDay: vi.fn(async () => undefined),
}));

vi.mock("#server/repositories/project.repo", () => ({
  findAllForSystemFanout: vi.fn(async () => []),
}));

vi.mock("#server/services/pages/sitemap-coverage", () => ({
  loadSitemapCoverage: vi.fn(async () => ({
    liveSitemapUrls: new Set(state.pages.map((p) => p.url)),
    stateOf: () => "listed" as const,
  })),
}));

vi.mock("#server/services/projects/access", () => ({
  requireProjectAccess: vi.fn(async () => ({
    id: 101,
    cuid: "proj-101",
    rootUrl: "https://example.com",
  })),
}));

vi.mock("#server/services/performance/overview", () => ({
  getProjectTopQueries: vi.fn(async () => []),
}));

vi.mock("#server/services/serp/list", () => ({
  listTrackedKeywordMovements: vi.fn(async () => []),
}));

import {
  getClsStatus,
  getCwvReport,
  getInpStatus,
  getLcpStatus,
} from "#server/services/cwv/report";
import { buildOnpageDailySnapshot } from "#server/services/pages/onpage-rollup";
import { getProjectMovers } from "#server/services/performance/movers";
import { getProjectPagesTechnicalOverview } from "#server/services/performance/pages-list";

function makeRun(
  overrides: Partial<CwvRunRow> & {
    pageId: number;
    capturedAt: Date;
  },
): CwvRunRow {
  return {
    cuid: `run-${overrides.pageId}-${overrides.capturedAt.getTime()}`,
    projectId: 101,
    device: "mobile",
    lcp: null,
    fid: null,
    inp: null,
    cls: null,
    fcp: null,
    ttfb: null,
    speedIndex: null,
    tbt: null,
    tti: null,
    performanceScore: null,
    accessibilityScore: null,
    bestPracticesScore: null,
    seoScore: null,
    lighthouseVersion: "13.0.0",
    runDurationMs: 1200,
    errorMessage: null,
    rawJsonUrl: null,
    ...overrides,
  };
}

function makePageFixture(id: number, slug: string): PageFixture {
  return {
    id,
    cuid: `page-${id}`,
    url: `https://example.com/${slug}`,
    title: `Page ${slug}`,
    canonicalUrl: null,
    statusCode: 200,
    metaRobots: null,
    robotsBlocked: false,
    lastStatusCheckAt: FIXED_NOW,
  };
}

function legacyCwvReport(projectId: number) {
  const runRows = filterRecentSuccessfulMobile(projectId, state.rawRuns);
  const pageUrlById = new Map(state.pages.map((p) => [p.id, p.url]));
  const latestPerPage = new Map<number, CwvRunRow>();
  for (const row of runRows) {
    if (!latestPerPage.has(row.pageId)) latestPerPage.set(row.pageId, row);
  }
  return {
    cwvData: Array.from(latestPerPage.values())
      .filter((row) => row.lcp != null || row.inp != null || row.cls != null)
      .map((row) => ({
        url: pageUrlById.get(row.pageId) ?? "",
        lcp: row.lcp == null ? null : Math.round(row.lcp * 100) / 100,
        lcpStatus: row.lcp == null ? null : getLcpStatus(row.lcp),
        inp: row.inp == null ? null : Math.round(row.inp),
        inpStatus: row.inp == null ? null : getInpStatus(row.inp),
        cls: row.cls == null ? null : Math.round(row.cls * 1000) / 1000,
        clsStatus: row.cls == null ? null : getClsStatus(row.cls),
      }))
      .filter((row) => row.url.length > 0)
      .sort((a, b) => a.url.localeCompare(b.url)),
  };
}

const filters = {
  startDate: "2026-07-29",
  endDate: "2026-08-26",
  country: "all",
};

describe("CWV latest-run callers behavioral parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    cwvRunRepoMocks.listByProjectIdOrderedByCapturedAtDesc.mockImplementation(
      async (projectId: number) =>
        filterRecentSuccessfulMobile(projectId, state.rawRuns),
    );
    cwvRunRepoMocks.listLatestVitalsByProjectId.mockImplementation(
      async (projectId: number) =>
        evalDistinctOnLatestVitals(projectId, state.rawRuns),
    );
    cwvRunRepoMocks.listLatestTwoLcpByProjectId.mockImplementation(
      async (projectId: number) =>
        evalRowNumberLatestTwoLcp(projectId, state.rawRuns),
    );

    state.pages = [
      makePageFixture(1, "regressed"),
      makePageFixture(2, "improved"),
      makePageFixture(3, "wobble"),
      makePageFixture(4, "single-run"),
      makePageFixture(5, "all-null-latest"),
      makePageFixture(6, "only-failed-and-desktop"),
    ];

    state.rawRuns = [
      // Page 1: regressed from 2.0s -> 4.6s, with newer failed & desktop runs that MUST be ignored,
      // plus a raw lab INP value (900) that MUST be hidden (null).
      makeRun({
        pageId: 1,
        capturedAt: new Date("2026-07-01T10:00:00.000Z"),
        lcp: 1.5,
        cls: 0.02,
      }),
      makeRun({
        pageId: 1,
        capturedAt: new Date("2026-08-10T10:00:00.000Z"),
        lcp: 2.0,
        cls: 0.05,
      }),
      makeRun({
        pageId: 1,
        capturedAt: new Date("2026-08-20T10:00:00.000Z"),
        lcp: 4.6,
        inp: 900,
        cls: 0.08,
      }),
      // Newer failed mobile run — must be excluded!
      makeRun({
        pageId: 1,
        capturedAt: new Date("2026-08-24T10:00:00.000Z"),
        lcp: null,
        cls: null,
        errorMessage: "LIGHTHOUSE_TIMEOUT",
      }),
      // Newer desktop run — must be excluded!
      makeRun({
        pageId: 1,
        device: "desktop",
        capturedAt: new Date("2026-08-25T10:00:00.000Z"),
        lcp: 0.9,
        cls: 0.01,
      }),

      // Page 2: improved from 3.8s -> 2.1s (good), plus an old >90d run that must be excluded.
      makeRun({
        pageId: 2,
        capturedAt: new Date("2026-04-01T10:00:00.000Z"),
        lcp: 9.0,
        cls: 0.5,
      }),
      makeRun({
        pageId: 2,
        capturedAt: new Date("2026-08-05T10:00:00.000Z"),
        lcp: 3.8,
        cls: 0.12,
      }),
      makeRun({
        pageId: 2,
        capturedAt: new Date("2026-08-21T10:00:00.000Z"),
        lcp: 2.1,
        inp: 800,
        cls: 0.04,
      }),

      // Page 3: < 0.5s LCP wobble (2.2s -> 2.4s) -> good, skipped in movers.
      makeRun({
        pageId: 3,
        capturedAt: new Date("2026-08-01T10:00:00.000Z"),
        lcp: 2.2,
        cls: 0.05,
      }),
      makeRun({
        pageId: 3,
        capturedAt: new Date("2026-08-22T10:00:00.000Z"),
        lcp: 2.4,
        cls: 0.05,
      }),

      // Page 4: only 1 successful run in 90d (needs-improvement LCP), skipped in movers.
      makeRun({
        pageId: 4,
        capturedAt: new Date("2026-08-22T10:00:00.000Z"),
        lcp: 3.1,
        cls: 0.05,
      }),

      // Page 5: newest successful run has all-null metrics (older run had good metrics).
      // Both legacy & DISTINCT ON pick the newest row and drop it from report/rollup.
      makeRun({
        pageId: 5,
        capturedAt: new Date("2026-08-01T10:00:00.000Z"),
        lcp: 1.8,
        cls: 0.02,
      }),
      makeRun({
        pageId: 5,
        capturedAt: new Date("2026-08-23T10:00:00.000Z"),
        lcp: null,
        inp: null,
        cls: null,
      }),

      // Page 6: only failed mobile runs and desktop runs -> no vitals at all.
      makeRun({
        pageId: 6,
        capturedAt: new Date("2026-08-23T10:00:00.000Z"),
        lcp: null,
        errorMessage: "DNS_ERROR",
      }),
      makeRun({
        pageId: 6,
        device: "desktop",
        capturedAt: new Date("2026-08-23T10:00:00.000Z"),
        lcp: 1.1,
        cls: 0.01,
      }),
    ];
  });

  it("getCwvReport uses listLatestVitalsByProjectId and matches legacy full-scan output exactly", async () => {
    const result = await getCwvReport("user-1", "proj-101");

    expect(cwvRunRepoMocks.listLatestVitalsByProjectId).toHaveBeenCalledWith(
      101,
    );
    expect(
      cwvRunRepoMocks.listByProjectIdOrderedByCapturedAtDesc,
    ).not.toHaveBeenCalled();

    expect(result).toEqual(legacyCwvReport(101));
    expect(result.cwvData).toEqual([
      {
        url: "https://example.com/improved",
        lcp: 2.1,
        lcpStatus: "good",
        inp: null,
        inpStatus: null,
        cls: 0.04,
        clsStatus: "good",
      },
      {
        url: "https://example.com/regressed",
        lcp: 4.6,
        lcpStatus: "poor",
        inp: null,
        inpStatus: null,
        cls: 0.08,
        clsStatus: "good",
      },
      {
        url: "https://example.com/single-run",
        lcp: 3.1,
        lcpStatus: "needs-improvement",
        inp: null,
        inpStatus: null,
        cls: 0.05,
        clsStatus: "good",
      },
      {
        url: "https://example.com/wobble",
        lcp: 2.4,
        lcpStatus: "good",
        inp: null,
        inpStatus: null,
        cls: 0.05,
        clsStatus: "good",
      },
    ]);
  });

  it("getProjectPagesTechnicalOverview uses listLatestVitalsByProjectId and preserves per-page cwvStatus", async () => {
    const result = await getProjectPagesTechnicalOverview(
      "user-1",
      "proj-101",
      filters,
      FIXED_NOW,
    );

    expect(cwvRunRepoMocks.listLatestVitalsByProjectId).toHaveBeenCalledWith(
      101,
    );
    expect(
      cwvRunRepoMocks.listByProjectIdOrderedByCapturedAtDesc,
    ).not.toHaveBeenCalled();

    const statusByUrl = Object.fromEntries(
      result.pages.map((p) => [p.url, p.cwvStatus]),
    );
    expect(statusByUrl).toEqual({
      "https://example.com/all-null-latest": null,
      "https://example.com/improved": "good",
      "https://example.com/only-failed-and-desktop": null,
      "https://example.com/regressed": "poor",
      "https://example.com/single-run": "needs-improvement",
      "https://example.com/wobble": "good",
    });
  });

  it("buildOnpageDailySnapshot uses listLatestVitalsByProjectId and preserves cwvGood/cwvTotal counts", async () => {
    const snapshot = await buildOnpageDailySnapshot(101, "2026-08-26");

    expect(cwvRunRepoMocks.listLatestVitalsByProjectId).toHaveBeenCalledWith(
      101,
    );
    expect(
      cwvRunRepoMocks.listByProjectIdOrderedByCapturedAtDesc,
    ).not.toHaveBeenCalled();

    // 4 measured pages (improved=good, wobble=good, single-run=needs-improvement, regressed=poor).
    // all-null-latest and only-failed-and-desktop stay out of the denominator.
    expect(snapshot.cwvTotal).toBe(4);
    expect(snapshot.cwvGood).toBe(2);
  });

  it("getProjectMovers uses listLatestTwoLcpByProjectId and computes exact 2-run LCP deltas", async () => {
    const { movers } = await getProjectMovers("user-1", "proj-101", filters);

    expect(cwvRunRepoMocks.listLatestTwoLcpByProjectId).toHaveBeenCalledWith(
      101,
    );
    expect(
      cwvRunRepoMocks.listByProjectIdOrderedByCapturedAtDesc,
    ).not.toHaveBeenCalled();

    // Regressions (positive delta) first, improvements second; <0.5s wobble, single-run,
    // failed/desktop runs, and all-null latest runs are excluded.
    expect(movers).toEqual([
      {
        key: "onpage-lcp-1",
        source: "onpage",
        label: "https://example.com/regressed",
        delta: 2.6,
        unit: "s LCP",
        current: "4.6 s · Schlecht",
        before: 2.0,
        after: 4.6,
        path: "/onpage/pages/page-1",
      },
      {
        key: "onpage-lcp-2",
        source: "onpage",
        label: "https://example.com/improved",
        delta: -1.7,
        unit: "s LCP",
        current: "2.1 s · Gut",
        before: 3.8,
        after: 2.1,
        path: "/onpage/pages/page-2",
      },
    ]);
  });

  it("matches legacy parity at scale (200 pages x 20 runs) with 95% fewer rows for 1-row callers and 90% fewer for movers", async () => {
    const pages: PageFixture[] = [];
    const runs: CwvRunRow[] = [];

    for (let p = 1; p <= 200; p += 1) {
      pages.push(makePageFixture(p, `page-${String(p).padStart(3, "0")}`));
      for (let r = 0; r < 20; r += 1) {
        const capturedAt = new Date(
          Date.UTC(2026, 6, 1 + r * 2, 12, 0, 0), // within 90d window
        );
        runs.push(
          makeRun({
            pageId: p,
            capturedAt,
            lcp: Number(
              (1.5 + (p % 5) * 0.4 + (r === 19 ? 0.6 : 0)).toFixed(2),
            ),
            cls: 0.05,
            inp: 300,
          }),
        );
      }
    }

    state.pages = pages;
    state.rawRuns = runs;

    const fullRows = filterRecentSuccessfulMobile(101, runs);
    const latestVitals = evalDistinctOnLatestVitals(101, runs);
    const latestTwoLcp = evalRowNumberLatestTwoLcp(101, runs);

    expect(fullRows).toHaveLength(4000);
    expect(Object.keys(fullRows[0]!)).toHaveLength(22);

    expect(latestVitals).toHaveLength(200);
    expect(Object.keys(latestVitals[0]!)).toHaveLength(5);

    expect(latestTwoLcp).toHaveLength(400);
    expect(Object.keys(latestTwoLcp[0]!)).toHaveLength(3);

    const report = await getCwvReport("user-1", "proj-101");
    expect(report).toEqual(legacyCwvReport(101));
    expect(report.cwvData).toHaveLength(200);

    const { movers } = await getProjectMovers("user-1", "proj-101", filters);
    expect(movers).toHaveLength(4);
    expect(movers.every((m) => m.delta === 0.6)).toBe(true);
  });
});
