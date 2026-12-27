import { beforeEach, describe, expect, it, vi } from "vitest";
import { latestCompareSitesName } from "#server/services/serp/compare-sites-name";
import type { SerpFeatureItem } from "~~/shared/types/serp-rankings";

const {
  listActiveIdsMock,
  listRecentFeatureItemsMock,
  listBySerpKeywordIdsMock,
} = vi.hoisted(() => ({
  listActiveIdsMock: vi.fn(),
  listRecentFeatureItemsMock: vi.fn(),
  listBySerpKeywordIdsMock: vi.fn(),
}));

vi.mock("#server/db", () => ({
  db: {},
}));

vi.mock("#server/repositories/tracked-keyword.repo", () => ({
  listActiveSerpKeywordIdsByProject: listActiveIdsMock,
}));

vi.mock("#server/repositories/serp-ranking.repo", () => ({
  listRecentFeatureItemsBySerpKeywordIds: listRecentFeatureItemsMock,
  listBySerpKeywordIds: listBySerpKeywordIdsMock,
  recentRankingsLowerBound: () => "2026-09-28",
}));

const featureItem = (
  overrides: Partial<SerpFeatureItem> & { type: SerpFeatureItem["type"] },
): SerpFeatureItem => ({
  rank: 1,
  domain: null,
  url: null,
  title: null,
  blockRankAbsolute: 4,
  rating: null,
  phone: null,
  cid: null,
  ...overrides,
});

describe("latestCompareSitesName", () => {
  beforeEach(() => {
    listActiveIdsMock.mockReset();
    listRecentFeatureItemsMock.mockReset();
    listBySerpKeywordIdsMock.mockReset();
  });

  it("uses listRecentFeatureItemsBySerpKeywordIds and falls back to earlier days when today lacks a compare_sites match", async () => {
    listActiveIdsMock.mockResolvedValueOnce([
      { serpKeywordId: 101 },
      { serpKeywordId: 102 },
      { serpKeywordId: 101 },
    ]);

    // Ordered date DESC:
    // - 2026-12-27 has only people_also_ask (no compare_sites)
    // - 2026-12-26 has compare_sites for a competitor only
    // - 2026-12-21 has compare_sites for our domain -> must be returned
    // - 2026-12-10 also has compare_sites for our domain -> older, must NOT win
    listRecentFeatureItemsMock.mockResolvedValueOnce([
      {
        date: "2026-12-27",
        featureItems: [
          featureItem({
            type: "people_also_ask",
            domain: "acme.de",
            title: "Wrong Block Type",
          }),
        ],
      },
      {
        date: "2026-12-26",
        featureItems: [
          featureItem({
            type: "compare_sites",
            domain: "other.de",
            title: "Other GmbH",
          }),
        ],
      },
      {
        date: "2026-12-21",
        featureItems: [
          featureItem({
            type: "compare_sites",
            rank: 3,
            domain: "www.acme.de",
            url: "https://www.acme.de/",
            title: "Acme Solar GmbH",
          }),
        ],
      },
      {
        date: "2026-12-10",
        featureItems: [
          featureItem({
            type: "compare_sites",
            rank: 1,
            domain: "acme.de",
            url: "https://acme.de/",
            title: "Old Name GmbH",
          }),
        ],
      },
    ]);

    const name = await latestCompareSitesName(7, "acme.de");

    expect(name).toBe("Acme Solar GmbH");
    expect(listBySerpKeywordIdsMock).not.toHaveBeenCalled();
    expect(listRecentFeatureItemsMock).toHaveBeenCalledWith(
      [101, 102],
      "2026-09-28",
      7,
    );
  });

  it("returns null when no recent feature_items row contains a titled compare_sites entry for the domain", async () => {
    listActiveIdsMock.mockResolvedValueOnce([{ serpKeywordId: 101 }]);
    listRecentFeatureItemsMock.mockResolvedValueOnce([
      {
        date: "2026-12-27",
        featureItems: [
          featureItem({
            type: "compare_sites",
            domain: "acme.de",
            title: "",
          }),
        ],
      },
    ]);

    const name = await latestCompareSitesName(7, "acme.de");

    expect(name).toBeNull();
  });
});
