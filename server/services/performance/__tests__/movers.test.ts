import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  SCENARIO_EXPECTED,
  SCENARIO_KEYWORDS,
  scenarioMovement,
} from "~~/shared/utils/__fixtures__/rank-movement-scenario";

const mocks = vi.hoisted(() => ({
  getProjectOverview: vi.fn(),
  listTrackedKeywordDtos: vi.fn(),
  requireProjectAccess: vi.fn(),
  listPages: vi.fn(),
  listCwvRuns: vi.fn(),
}));

vi.mock("#server/services/performance/overview", () => ({
  getProjectOverview: mocks.getProjectOverview,
}));
vi.mock("#server/services/serp/list", () => ({
  listTrackedKeywordDtos: mocks.listTrackedKeywordDtos,
}));
vi.mock("#server/services/projects/access", () => ({
  requireProjectAccess: mocks.requireProjectAccess,
}));
vi.mock("#server/repositories/page.repo", () => ({
  listByProjectId: mocks.listPages,
}));
vi.mock("#server/repositories/cwv-run.repo", () => ({
  listByProjectIdOrderedByCapturedAtDesc: mocks.listCwvRuns,
}));
vi.mock("#server/services/cwv/report", () => ({
  getLcpStatus: () => "poor",
}));
vi.mock("#server/utils/db-retry", () => ({
  withDbRetry: <T>(run: () => Promise<T>) => run(),
}));

const filters = {
  startDate: "2026-11-15",
  endDate: "2026-11-29",
  compare: "previous" as const,
  country: "all",
};

async function movers() {
  const { getProjectMovers } =
    await import("#server/services/performance/movers");
  return (await getProjectMovers("user-1", "project-1", filters)).movers;
}

const topQuery = (overrides: Record<string, unknown>) => ({
  id: "kq-cuid",
  query: "serp tracking",
  position: 9.8,
  change: 4.4,
  recentPosition: 9.8,
  previousPosition: 14.2,
  ...overrides,
});

beforeEach(() => {
  mocks.requireProjectAccess.mockResolvedValue({
    id: 7,
    rootUrl: "https://example.com",
  });
  mocks.getProjectOverview.mockResolvedValue({ topQueries: [] });
  mocks.listTrackedKeywordDtos.mockResolvedValue([]);
  mocks.listPages.mockResolvedValue([]);
  mocks.listCwvRuns.mockResolvedValue([]);
});

describe("getProjectMovers", () => {
  it("carries before, after and the keyword page of a GSC query", async () => {
    mocks.getProjectOverview.mockResolvedValue({
      topQueries: [topQuery({}), topQuery({ id: "unchanged", change: 0 })],
    });

    expect(await movers()).toEqual([
      expect.objectContaining({
        source: "gsc",
        delta: 4.4,
        before: 14.2,
        after: 9.8,
        path: "/search-console/keywords/kq-cuid",
      }),
    ]);
  });

  // RANKH-115: an unknown position has no movement, so it is neither a
  // winner nor a loser.
  it("lists no SERP mover for a keyword without a movement", async () => {
    mocks.listTrackedKeywordDtos.mockResolvedValue([
      {
        id: "kw",
        keyword: "kw",
        active: true,
        pending: false,
        position: null,
        positionUnknown: true,
        previousPosition: 11,
        change: null,
        movement: null,
      },
    ]);

    expect(await movers()).toEqual([]);
  });

  it("links no page for a query without a keyword_queries row", async () => {
    mocks.getProjectOverview.mockResolvedValue({
      topQueries: [topQuery({ id: "serp tracking" })],
    });

    expect((await movers())[0]!.path).toBeNull();
  });

  it("carries the previous and current rank of a tracked keyword", async () => {
    mocks.listTrackedKeywordDtos.mockResolvedValue([
      {
        id: "tk 1",
        keyword: "rank tracker",
        active: true,
        pending: false,
        change: 8,
        position: 6,
        previousPosition: 14,
        movement: { kind: "moved", from: 14, to: 6 },
      },
      {
        id: "tk-2",
        keyword: "level",
        active: true,
        pending: false,
        change: 0,
        position: 3,
        previousPosition: 3,
        movement: null,
      },
      {
        id: "tk-3",
        keyword: "first measurement",
        active: true,
        pending: false,
        change: null,
        position: 3,
        previousPosition: null,
        movement: null,
      },
    ]);

    expect(await movers()).toEqual([
      expect.objectContaining({
        source: "serp",
        delta: 8,
        before: 14,
        after: 6,
        path: "/serp-tracking/rankings/tk%201",
      }),
    ]);
  });

  /* RANKH-147: the dashboard names the day of its SERP rows. */
  it("carries the day of a SERP row's newest measurement", async () => {
    mocks.listTrackedKeywordDtos.mockResolvedValue([
      {
        id: "tk-1",
        keyword: "rank tracker",
        active: true,
        pending: false,
        change: 8,
        position: 6,
        measuredOn: "2026-12-24",
        movement: { kind: "moved", from: 14, to: 6 },
      },
    ]);
    mocks.getProjectOverview.mockResolvedValue({
      topQueries: [topQuery({})],
    });

    const rows = await movers();
    expect(rows.find((row) => row.source === "serp")?.measuredOn).toBe(
      "2026-12-24",
    );
    expect(rows.find((row) => row.source === "gsc")).not.toHaveProperty(
      "measuredOn",
    );
  });

  /* RANKH-148: the SERP overview's rule, order and count per direction. */
  it("lists keywords that left or entered the list, the biggest of each direction first", async () => {
    mocks.listTrackedKeywordDtos.mockResolvedValue(
      SCENARIO_KEYWORDS.map((entry) => ({
        id: entry.keyword,
        keyword: entry.keyword,
        active: true,
        pending: false,
        position: entry.after,
        previousPosition: entry.before,
        change:
          entry.before !== null && entry.after !== null
            ? entry.before - entry.after
            : null,
        movement: scenarioMovement(entry),
      })),
    );

    const rows = await movers();
    expect(rows.map((row) => row.label)).toEqual([
      ...SCENARIO_EXPECTED.winners,
      ...SCENARIO_EXPECTED.losers,
    ]);
    /* No made-up difference: a keyword that left has no delta. */
    expect(rows.find((row) => row.label === "zahnarzt jena")).toMatchObject({
      delta: null,
      before: 4,
      after: null,
      current: "—",
      movement: { kind: "left", from: 4, depth: 30 },
    });
    expect(rows.find((row) => row.label === "zahnarzt weimar")).toMatchObject({
      delta: -20,
      before: 5,
      after: 25,
    });
  });

  it("takes up to four SERP movers per direction", async () => {
    mocks.listTrackedKeywordDtos.mockResolvedValue(
      [1, 2, 3, 4, 5, -1, -2].map((change) => ({
        id: `c${change}`,
        keyword: `c${change}`,
        active: true,
        pending: false,
        change,
        position: 10,
        previousPosition: 10 + change,
        movement: { kind: "moved", from: 10 + change, to: 10 },
      })),
    );

    expect((await movers()).map((row) => row.label)).toEqual([
      "c5",
      "c4",
      "c3",
      "c2",
      "c-2",
      "c-1",
    ]);
  });

  it("carries both LCP readings and the page, and drops noise", async () => {
    mocks.listPages.mockResolvedValue([
      { id: 1, cuid: "page-a", url: "https://example.com/a" },
      { id: 2, cuid: "page-b", url: "https://example.com/b" },
    ]);
    // Newest first, as the repository orders them.
    mocks.listCwvRuns.mockResolvedValue([
      { pageId: 1, lcp: 4.3 },
      { pageId: 2, lcp: 2.4 },
      { pageId: 1, lcp: 2.1 },
      { pageId: 2, lcp: 2.1 },
    ]);

    expect(await movers()).toEqual([
      expect.objectContaining({
        source: "onpage",
        label: "https://example.com/a",
        delta: 2.2,
        before: 2.1,
        after: 4.3,
        path: "/onpage/pages/page-a",
      }),
    ]);
  });
});
