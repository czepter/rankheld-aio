import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireProjectAccess: vi.fn(),
  resolveTrackedKeywordByText: vi.fn(),
  listRecentBySerpKeywordId: vi.fn(),
}));

vi.mock("#server/services/projects/access", () => ({
  requireProjectAccess: mocks.requireProjectAccess,
}));
vi.mock("#server/services/serp/keyword-lookup", () => ({
  resolveTrackedKeywordByText: mocks.resolveTrackedKeywordByText,
}));
vi.mock("#server/repositories/serp-ranking.repo", () => ({
  listRecentBySerpKeywordId: mocks.listRecentBySerpKeywordId,
}));

const { getRawSerpRankingForMcp } = await import("../mcp-serp-raw");
const { isSystemContext } = await import("#server/services/context");

describe("getRawSerpRankingForMcp", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("goes straight to the raw rows when serpKeywordId is given, skipping project resolution", async () => {
    mocks.listRecentBySerpKeywordId.mockResolvedValue([{ date: "2026-09-21" }]);

    const result = await getRawSerpRankingForMcp({
      serpKeywordId: 42,
      limit: 3,
    });

    expect(mocks.requireProjectAccess).not.toHaveBeenCalled();
    expect(mocks.listRecentBySerpKeywordId).toHaveBeenCalledWith(42, 3);
    expect(result).toEqual({
      status: "found",
      rows: [{ date: "2026-09-21" }],
    });
  });

  it("resolves project + keyword with a system actor, not an ownership check", async () => {
    mocks.requireProjectAccess.mockResolvedValue({ id: 11 });
    mocks.resolveTrackedKeywordByText.mockResolvedValue({
      status: "found",
      match: { serpKeywordId: 7 },
    });
    mocks.listRecentBySerpKeywordId.mockResolvedValue([{ date: "2026-09-21" }]);

    await getRawSerpRankingForMcp({
      projectCuid: "p1",
      keyword: "hochzeitsfotograf jena",
      limit: 3,
    });

    const [actor, projectCuid] = mocks.requireProjectAccess.mock.calls[0]!;
    expect(isSystemContext(actor)).toBe(true);
    expect(projectCuid).toBe("p1");
    expect(mocks.resolveTrackedKeywordByText).toHaveBeenCalledWith(
      11,
      "hochzeitsfotograf jena",
      undefined,
    );
    expect(mocks.listRecentBySerpKeywordId).toHaveBeenCalledWith(7, 3);
  });

  it("propagates an ambiguous keyword lookup instead of guessing", async () => {
    mocks.requireProjectAccess.mockResolvedValue({ id: 11 });
    const candidates = [{ serpKeywordId: 7 }, { serpKeywordId: 8 }];
    mocks.resolveTrackedKeywordByText.mockResolvedValue({
      status: "ambiguous",
      candidates,
    });

    const result = await getRawSerpRankingForMcp({
      projectCuid: "p1",
      keyword: "hochzeitsfotograf jena",
      limit: 3,
    });

    expect(result).toEqual({ status: "ambiguous", candidates });
    expect(mocks.listRecentBySerpKeywordId).not.toHaveBeenCalled();
  });

  it("reports not_found when the technical unit has no stored rows", async () => {
    mocks.listRecentBySerpKeywordId.mockResolvedValue([]);

    const result = await getRawSerpRankingForMcp({
      serpKeywordId: 42,
      limit: 3,
    });

    expect(result).toEqual({ status: "not_found" });
  });
});
