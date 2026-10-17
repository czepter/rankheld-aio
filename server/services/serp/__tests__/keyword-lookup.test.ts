import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  listByProjectOrderedByCreatedAtDesc: vi.fn(),
  findByIds: vi.fn(),
}));

vi.mock("#server/repositories/tracked-keyword.repo", () => ({
  listByProjectOrderedByCreatedAtDesc:
    mocks.listByProjectOrderedByCreatedAtDesc,
}));
vi.mock("#server/repositories/serp-keyword.repo", () => ({
  findByIds: mocks.findByIds,
}));

const { resolveTrackedKeywordByText } = await import("../keyword-lookup");

const PROJECT_ID = 11;

describe("resolveTrackedKeywordByText", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns not_found when nothing tracked matches the keyword text", async () => {
    mocks.listByProjectOrderedByCreatedAtDesc.mockResolvedValue([
      { cuid: "tk_1", serpKeywordId: 1, normalizedKeyword: "laufschuhe" },
    ]);

    const result = await resolveTrackedKeywordByText(
      PROJECT_ID,
      "laufschuhe herren",
    );

    expect(result).toEqual({ status: "not_found" });
    expect(mocks.findByIds).not.toHaveBeenCalled();
  });

  it("resolves a single unambiguous match", async () => {
    mocks.listByProjectOrderedByCreatedAtDesc.mockResolvedValue([
      {
        cuid: "tk_1",
        serpKeywordId: 7,
        normalizedKeyword: "laufschuhe herren",
      },
    ]);
    mocks.findByIds.mockResolvedValue([
      {
        id: 7,
        device: "desktop",
        locationCode: 2276,
        languageCode: "de",
      },
    ]);

    const result = await resolveTrackedKeywordByText(
      PROJECT_ID,
      "Laufschuhe Herren",
    );

    expect(result).toEqual({
      status: "found",
      match: {
        trackedKeywordCuid: "tk_1",
        serpKeywordId: 7,
        device: "desktop",
        locationCode: 2276,
        languageCode: "de",
      },
    });
  });

  it("reports ambiguous when the same keyword text tracks desktop and mobile", async () => {
    mocks.listByProjectOrderedByCreatedAtDesc.mockResolvedValue([
      {
        cuid: "tk_desktop",
        serpKeywordId: 7,
        normalizedKeyword: "laufschuhe herren",
      },
      {
        cuid: "tk_mobile",
        serpKeywordId: 8,
        normalizedKeyword: "laufschuhe herren",
      },
    ]);
    mocks.findByIds.mockResolvedValue([
      { id: 7, device: "desktop", locationCode: 2276, languageCode: "de" },
      { id: 8, device: "mobile", locationCode: 2276, languageCode: "de" },
    ]);

    const result = await resolveTrackedKeywordByText(
      PROJECT_ID,
      "laufschuhe herren",
    );

    expect(result.status).toBe("ambiguous");
    expect(
      result.status === "ambiguous" &&
        result.candidates.map((c) => c.device).sort(),
    ).toEqual(["desktop", "mobile"]);
  });

  it("disambiguates by device when both technical units are tracked", async () => {
    mocks.listByProjectOrderedByCreatedAtDesc.mockResolvedValue([
      {
        cuid: "tk_desktop",
        serpKeywordId: 7,
        normalizedKeyword: "laufschuhe herren",
      },
      {
        cuid: "tk_mobile",
        serpKeywordId: 8,
        normalizedKeyword: "laufschuhe herren",
      },
    ]);
    mocks.findByIds.mockResolvedValue([
      { id: 7, device: "desktop", locationCode: 2276, languageCode: "de" },
      { id: 8, device: "mobile", locationCode: 2276, languageCode: "de" },
    ]);

    const result = await resolveTrackedKeywordByText(
      PROJECT_ID,
      "laufschuhe herren",
      "mobile",
    );

    expect(result).toEqual({
      status: "found",
      match: {
        trackedKeywordCuid: "tk_mobile",
        serpKeywordId: 8,
        device: "mobile",
        locationCode: 2276,
        languageCode: "de",
      },
    });
  });
});
