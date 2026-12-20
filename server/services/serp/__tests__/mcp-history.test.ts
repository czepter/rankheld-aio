import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireProjectAccess: vi.fn(),
  resolveTrackedKeywordByText: vi.fn(),
  getTrackedKeywordDetail: vi.fn(),
}));

vi.mock("#server/services/projects/access", () => ({
  requireProjectAccess: mocks.requireProjectAccess,
}));
vi.mock("#server/services/serp/keyword-lookup", () => ({
  resolveTrackedKeywordByText: mocks.resolveTrackedKeywordByText,
}));
vi.mock("#server/services/serp/detail", () => ({
  getTrackedKeywordDetail: mocks.getTrackedKeywordDetail,
}));

const { getSerpKeywordHistoryForMcp } = await import("../mcp-history");

const PROJECT = { id: 11, rootUrl: "https://example.com" };
const DATE_RANGE = { from: "2026-01-01", to: "2026-01-31" };

describe("getSerpKeywordHistoryForMcp", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireProjectAccess.mockResolvedValue(PROJECT);
  });

  it("checks project ownership before anything else", async () => {
    mocks.resolveTrackedKeywordByText.mockResolvedValue({
      status: "found",
      match: { trackedKeywordCuid: "tk_1" },
    });
    mocks.getTrackedKeywordDetail.mockResolvedValue({ position: 4 });

    await getSerpKeywordHistoryForMcp({
      userId: "u1",
      projectCuid: "p1",
      keyword: "laufschuhe herren",
      dateRange: DATE_RANGE,
    });

    expect(mocks.requireProjectAccess).toHaveBeenCalledWith(
      "u1",
      "p1",
      "project.read",
    );
  });

  it("resolves by keyword text when no cuid is given, then loads the detail", async () => {
    mocks.resolveTrackedKeywordByText.mockResolvedValue({
      status: "found",
      match: { trackedKeywordCuid: "tk_1" },
    });
    mocks.getTrackedKeywordDetail.mockResolvedValue({ position: 4 });

    const result = await getSerpKeywordHistoryForMcp({
      userId: "u1",
      projectCuid: "p1",
      keyword: "laufschuhe herren",
      device: "mobile",
      dateRange: DATE_RANGE,
    });

    expect(mocks.resolveTrackedKeywordByText).toHaveBeenCalledWith(
      PROJECT.id,
      "laufschuhe herren",
      "mobile",
    );
    expect(mocks.getTrackedKeywordDetail).toHaveBeenCalledWith(
      PROJECT.id,
      "example.com",
      "tk_1",
      { startDate: "2026-01-01", endDate: "2026-01-31", compare: "previous" },
    );
    expect(result).toEqual({ status: "found", detail: { position: 4 } });
  });

  it("skips the text lookup when a tracked_keyword_cuid is given directly", async () => {
    mocks.getTrackedKeywordDetail.mockResolvedValue({ position: 9 });

    await getSerpKeywordHistoryForMcp({
      userId: "u1",
      projectCuid: "p1",
      trackedKeywordCuid: "tk_direct",
      dateRange: DATE_RANGE,
    });

    expect(mocks.resolveTrackedKeywordByText).not.toHaveBeenCalled();
    expect(mocks.getTrackedKeywordDetail).toHaveBeenCalledWith(
      PROJECT.id,
      "example.com",
      "tk_direct",
      expect.objectContaining({ compare: "previous" }),
    );
  });

  it("propagates an ambiguous lookup instead of guessing a keyword", async () => {
    const candidates = [{ trackedKeywordCuid: "tk_a" }];
    mocks.resolveTrackedKeywordByText.mockResolvedValue({
      status: "ambiguous",
      candidates,
    });

    const result = await getSerpKeywordHistoryForMcp({
      userId: "u1",
      projectCuid: "p1",
      keyword: "laufschuhe",
      dateRange: DATE_RANGE,
    });

    expect(result).toEqual({ status: "ambiguous", candidates });
    expect(mocks.getTrackedKeywordDetail).not.toHaveBeenCalled();
  });

  it("reports not_found when the detail lookup finds no such tracked keyword", async () => {
    mocks.getTrackedKeywordDetail.mockResolvedValue(null);

    const result = await getSerpKeywordHistoryForMcp({
      userId: "u1",
      projectCuid: "p1",
      trackedKeywordCuid: "tk_gone",
      dateRange: DATE_RANGE,
    });

    expect(result).toEqual({ status: "not_found" });
  });
});
