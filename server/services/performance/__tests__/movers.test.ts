import { beforeEach, describe, expect, it, vi } from "vitest";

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

  // RANKH-115: the list DTO has no change unless both positions are known,
  // so an unknown position is neither a winner nor a loser.
  it("lists no SERP mover for a keyword without a change", async () => {
    mocks.listTrackedKeywordDtos.mockResolvedValue([
      {
        id: "kw",
        keyword: "kw",
        position: null,
        positionUnknown: true,
        previousPosition: 11,
        change: null,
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
        change: 8,
        position: 6,
        previousPosition: 14,
      },
      {
        id: "tk-2",
        keyword: "level",
        change: 0,
        position: 3,
        previousPosition: 3,
      },
      {
        id: "tk-3",
        keyword: "new",
        change: null,
        position: 3,
        previousPosition: null,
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
