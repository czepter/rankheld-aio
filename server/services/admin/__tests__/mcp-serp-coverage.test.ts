import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireProjectAccess: vi.fn(),
  listByProject: vi.fn(),
  findByIds: vi.fn(),
  listBySerpKeywordIds: vi.fn(),
  listBySerpKeywordIdsEnqueuedInRange: vi.fn(),
}));

vi.mock("#server/services/projects/access", () => ({
  requireProjectAccess: mocks.requireProjectAccess,
}));
vi.mock("#server/repositories/tracked-keyword.repo", () => ({
  listByProject: mocks.listByProject,
}));
vi.mock("#server/repositories/serp-keyword.repo", () => ({
  findByIds: mocks.findByIds,
}));
vi.mock("#server/repositories/serp-ranking.repo", () => ({
  listBySerpKeywordIds: mocks.listBySerpKeywordIds,
}));
vi.mock("#server/repositories/serp-task-log.repo", () => ({
  listBySerpKeywordIdsEnqueuedInRange:
    mocks.listBySerpKeywordIdsEnqueuedInRange,
}));

const { diagnoseSerpCoverageForMcp } = await import("../mcp-serp-coverage");
const { isSystemContext } = await import("#server/services/context");

const item = (rank: number, domain: string) => ({
  rank,
  domain,
  url: `https://${domain}/p${rank}`,
  title: "t",
});

const task = (
  providerTaskId: string,
  enqueuedAt: string,
  retrievedAt: string | null,
  abandonedAt: string | null = null,
) => ({
  providerTaskId,
  serpKeywordId: 7,
  enqueuedAt: new Date(enqueuedAt),
  retrievedAt: retrievedAt ? new Date(retrievedAt) : null,
  abandonedAt: abandonedAt ? new Date(abandonedAt) : null,
});

describe("diagnoseSerpCoverageForMcp", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireProjectAccess.mockResolvedValue({
      id: 11,
      rootUrl: "https://www.50mm-freunde.de",
    });
    mocks.listByProject.mockResolvedValue([
      {
        serpKeywordId: 7,
        keyword: "hochzeitsfotograf jena",
        normalizedKeyword: "hochzeitsfotograf jena",
        active: true,
      },
      {
        serpKeywordId: 8,
        keyword: "paused",
        normalizedKeyword: "paused",
        active: false,
      },
    ]);
    mocks.findByIds.mockResolvedValue([
      {
        id: 7,
        device: "desktop",
        fetchFrequency: "high",
        active: true,
        lastEnqueuedAt: null,
        lastMeasuredAt: null,
      },
    ]);
    mocks.listBySerpKeywordIds.mockResolvedValue([
      {
        serpKeywordId: 7,
        date: "2026-09-20",
        items: [item(1, "a.de"), item(12, "www.50mm-freunde.de")],
        resultCount: 2,
        providerTaskId: "t1",
        fetchedAt: new Date("2026-09-20T02:00:00Z"),
      },
      {
        serpKeywordId: 7,
        date: "2026-09-22",
        items: [item(1, "a.de"), item(50, "50mm-freunde.com")],
        resultCount: 2,
        providerTaskId: "t4",
        fetchedAt: new Date("2026-09-22T02:00:00Z"),
      },
    ]);
    mocks.listBySerpKeywordIdsEnqueuedInRange.mockResolvedValue([
      task("t1", "2026-09-20T01:00:00Z", "2026-09-20T02:00:00Z"),
      task("t2", "2026-09-21T01:00:00Z", "2026-09-22T02:00:00Z"),
      task("t4", "2026-09-22T01:00:00Z", "2026-09-22T02:00:00Z"),
    ]);
  });

  it("resolves the project with a system actor and only reads active keywords", async () => {
    await diagnoseSerpCoverageForMcp({
      projectCuid: "p1",
      startDate: "2026-09-20",
      endDate: "2026-09-22",
    });

    const [actor, cuid] = mocks.requireProjectAccess.mock.calls[0]!;
    expect(isSystemContext(actor)).toBe(true);
    expect(cuid).toBe("p1");
    expect(mocks.listBySerpKeywordIds).toHaveBeenCalledWith([7], "2026-09-20");
  });

  it("classifies every day as ranked, not_found or missing", async () => {
    const result = await diagnoseSerpCoverageForMcp({
      projectCuid: "p1",
      startDate: "2026-09-20",
      endDate: "2026-09-22",
    });

    const [keyword] = result.keywords;
    expect(keyword!.days.map((d) => [d.date, d.status])).toEqual([
      ["2026-09-20", "ranked"],
      ["2026-09-21", "missing"],
      ["2026-09-22", "not_found"],
    ]);
    expect(keyword!.days[0]).toMatchObject({
      rank: 12,
      deepestRank: 12,
      resultCount: 2,
      providerTaskId: "t1",
    });
    // The .com sibling is a near match, never counted as the own domain.
    expect(keyword!.days[2]).toMatchObject({
      deepestRank: 50,
      nearMatches: ["50mm-freunde.com#50"],
    });
    expect(keyword!.days[1]!.tasks).toEqual([
      {
        providerTaskId: "t2",
        enqueuedAt: "2026-09-21T01:00:00.000Z",
        retrievedAt: "2026-09-22T02:00:00.000Z",
        abandonedAt: null,
      },
    ]);
  });

  it("flags retrieved tasks whose result is on no stored row (overwritten or re-dated)", async () => {
    const result = await diagnoseSerpCoverageForMcp({
      projectCuid: "p1",
      startDate: "2026-09-20",
      endDate: "2026-09-22",
    });

    expect(result.keywords[0]!.retrievedTasksWithoutRow).toEqual(["t2"]);
    expect(result.keywords[0]!.summary).toEqual({
      ranked: 1,
      notFound: 1,
      missing: 1,
    });
  });

  it("mirrors the chart's per-day totals", async () => {
    const result = await diagnoseSerpCoverageForMcp({
      projectCuid: "p1",
      startDate: "2026-09-20",
      endDate: "2026-09-22",
    });

    expect(result.daily).toEqual([
      { date: "2026-09-20", tracked: 1, measured: 1, ranked: 1 },
      { date: "2026-09-21", tracked: 1, measured: 0, ranked: 0 },
      { date: "2026-09-22", tracked: 1, measured: 1, ranked: 0 },
    ]);
  });

  it("narrows to one keyword by text", async () => {
    const result = await diagnoseSerpCoverageForMcp({
      projectCuid: "p1",
      startDate: "2026-09-20",
      endDate: "2026-09-20",
      keyword: "Nope",
    });

    expect(result.keywords).toEqual([]);
    expect(mocks.listBySerpKeywordIds).not.toHaveBeenCalled();
  });
});
