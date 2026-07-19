import { describe, expect, it } from "vitest";
import type {
  KeywordRankingDetail,
  RankHistoryPoint,
  SerpSnapshot,
} from "../serp-rankings";

describe("serp-rankings detail DTOs", () => {
  it("shapes a KeywordRankingDetail", () => {
    const detail: KeywordRankingDetail = {
      id: "kw_123",
      keyword: "seo tool",
      device: "desktop",
      locationCode: 2276,
      languageCode: "de",
      targetPageUrl: null,
      active: true,
      position: 4,
      bestPosition: 3,
      worstPosition: 9,
      avgPosition: 5.2,
      change: 2,
      features: ["featured_snippet"],
      searchVolume: 1200,
      gscAvgPosition: null,
      gscClicks: null,
      gscClicksChangePercent: null,
      lastMeasuredAt: "2026-07-18T06:00:00.000Z",
      pending: false,
    };
    expect(detail.id).toBe("kw_123");
  });

  it("shapes a RankHistoryPoint with nullable gsc fields (gap = null, never 0)", () => {
    const point: RankHistoryPoint = {
      date: "2026-07-01",
      exactRank: 5,
      gscClicks: null,
    };
    expect(point.gscClicks).toBeNull();
  });

  it("shapes a SerpSnapshot with an ownRank marker", () => {
    const snapshot: SerpSnapshot = {
      measuredAt: "2026-07-18T06:00:00.000Z",
      ownDomain: "acme.de",
      ownRank: 4,
      items: [{ rank: 1, url: "https://x.de", domain: "x.de", title: "X" }],
      features: ["people_also_ask"],
    };
    expect(snapshot.items[0]!.rank).toBe(1);
  });
});
