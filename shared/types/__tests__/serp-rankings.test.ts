import { describe, expect, it } from "vitest";
import type {
  KeywordRankingDetail,
  RankHistoryPoint,
  SerpSnapshot,
  TrackedKeywordDto,
} from "../serp-rankings";

describe("serp-rankings detail DTOs", () => {
  it("shapes a KeywordRankingDetail", () => {
    const detail: KeywordRankingDetail = {
      id: "kw_123",
      keyword: "seo tool",
      spendLimitedDays: [],
      device: "desktop",
      locationCode: 2276,
      languageCode: "de",
      targetPageUrl: null,
      active: true,
      groupId: "grp_brand",
      groupName: "Brand",
      groupIsManual: true,
      fetchFrequency: "medium",
      position: 4,
      positionUnknown: false,
      checkedDepth: null,
      bestPosition: 3,
      bestPositionDate: "2026-07-10",
      worstPosition: 9,
      worstPositionDate: "2026-07-05",
      avgPosition: 5.2,
      avgPositionDelta: -1.1,
      measuredDays: 14,
      foundDays: 13,
      change: 2,
      features: ["featured_snippet"],
      searchVolume: 1200,
      cpc: 0.8,
      lowTopOfPageBid: null,
      highTopOfPageBid: null,
      competitionIndex: null,
      competition: "MEDIUM",
      monthlySearches: [{ year: 2026, month: 6, searchVolume: 1100 }],
      aiOverview: {
        measuredDays: 14,
        onPageDays: 3,
        ownDays: 1,
        sourceDays: { "acme.de": 1 },
      },
      gscAvgPosition: null,
      gscClicks: null,
      gscClicksChangePercent: null,
      lastMeasuredAt: "2026-07-18T06:00:00.000Z",
      pending: false,
      compareSites: {
        measuredDays: 14,
        onPageDays: 14,
        ownDays: 14,
        latest: { blockPosition: 4, ownPosition: 4, url: null },
      },
    };
    expect(detail.id).toBe("kw_123");
  });

  it("shapes a RankHistoryPoint with nullable gsc fields (gap = null, never 0)", () => {
    const point: RankHistoryPoint = {
      date: "2026-07-01",
      exactRank: 5,
      rankUnknown: false,
      checkedDepth: null,
      gscClicks: null,
      competitorsPresent: null,
      serpMovement: null,
      featureCount: null,
      searchVolume: null,
      avgRankRolling: null,
      bestRankRolling: null,
      worstRankRolling: null,
      rankRangeRolling: null,
      compareSitesOnPage: null,
      compareSitesBlockPosition: null,
      compareSitesOwnPosition: null,
    };
    expect(point.gscClicks).toBeNull();
  });

  it("shapes a TrackedKeywordDto with the resolved group fields", () => {
    const dto: TrackedKeywordDto = {
      id: "kw_123",
      keyword: "seo tool",
      addedOn: null,
      device: "desktop",
      locationCode: 2276,
      locationName: "Germany",
      languageCode: "de",
      source: "manual",
      targetPageUrl: null,
      active: true,
      fetchFrequency: "medium",
      position: 4,
      positionUnknown: false,
      checkedDepth: null,
      previousPosition: 6,
      change: 2,
      movement: { kind: "moved", from: 3, to: 1 },
      measuredOn: "2026-07-18",
      features: [],
      searchVolume: 1200,
      lastMeasuredAt: "2026-07-18T06:00:00.000Z",
      pending: false,
      rankingUrl: "https://acme.de/tools",
      rankingTitle: "Hochzeitsfotograf Jena — 50mm freunde",
      rankingPage: null,
      competitors: {
        top: {
          domain: "sophie-zahn.com",
          label: null,
          rank: 4,
          placesAhead: 14,
          wasAhead: true,
        },
        ahead: 3,
        onSerp: 5,
        tracked: 5,
      },
      cannibalizationUrls: [],
      groupId: "grp_brand",
      groupName: "Brand",
      groupIsManual: true,
    };
    expect(dto.groupId).toBe("grp_brand");
    expect(dto.groupIsManual).toBe(true);
    expect(dto.rankingTitle).toBe("Hochzeitsfotograf Jena — 50mm freunde");
    expect(dto.competitors.top?.rank).toBe(4);
    expect(dto.competitors.ahead).toBe(3);
  });

  it("shapes a SerpSnapshot with an ownRank marker", () => {
    const snapshot: SerpSnapshot = {
      measuredAt: "2026-07-18T06:00:00.000Z",
      ownDomain: "acme.de",
      ownRank: 4,
      items: [{ rank: 1, url: "https://x.de", domain: "x.de", title: "X" }],
      features: ["people_also_ask"],
      featureItems: [],
      aiOverviewSections: [],
      featureOwnership: {},
      previousMeasuredAt: null,
      previousItems: [],
      competitors: [],
      movement: { entered: 0, left: 0 },
      comparedDepth: null,
      seResultsCount: 1200000,
      checkUrl: "https://www.google.de/search?q=x",
      spellCorrection: null,
      refinementChips: [],
      restoredFromWeb: false,
      adsPresent: false,
    };
    expect(snapshot.items[0]!.rank).toBe(1);
  });
});
