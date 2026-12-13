import { describe, it, expect } from "vitest";
import {
  mergeRankingTrendCounts,
  rankingPeriodReach,
} from "../project-performance-ranking-counts";

describe("mergeRankingTrendCounts", () => {
  const trend = [
    { date: "2026-05-01", clicks: 3 },
    { date: "2026-05-02", clicks: 5 },
  ];

  it("merges per-day ranking counts onto matching trend points by date", () => {
    const result = mergeRankingTrendCounts(trend, {
      keywords: [
        { date: "2026-05-01", top1: 1, top3: 2, top10: 8 },
        { date: "2026-05-02", top1: 0, top3: 3, top10: 11 },
      ],
      pages: [{ date: "2026-05-02", top10: 4 }],
      newKeywords: [{ date: "2026-05-01", count: 2 }],
      newPages: [{ date: "2026-05-02", count: 5 }],
    });

    expect(result[0]).toMatchObject({
      date: "2026-05-01",
      clicks: 3,
      keywordsTop1: 1,
      keywordsTop3: 2,
      keywordsTop10: 8,
      pagesTop10: 0,
      newKeywords: 2,
      newPages: 0,
    });
    expect(result[1]).toMatchObject({
      date: "2026-05-02",
      keywordsTop1: 0,
      keywordsTop3: 3,
      keywordsTop10: 11,
      pagesTop10: 4,
      newKeywords: 0,
      newPages: 5,
    });
  });

  it("defaults every ranking field to zero when no count rows exist", () => {
    const result = mergeRankingTrendCounts(trend, {
      keywords: [],
      pages: [],
      newKeywords: [],
      newPages: [],
    });

    expect(result[0]).toMatchObject({
      keywordsTop1: 0,
      keywordsTop3: 0,
      keywordsTop10: 0,
      pagesTop10: 0,
      newKeywords: 0,
      newPages: 0,
    });
  });

  it("coerces unknown SQL aggregate values (bigint/string) to numbers", () => {
    const result = mergeRankingTrendCounts(trend, {
      keywords: [{ date: "2026-05-01", top1: "1", top3: "2", top10: "8" }],
      pages: [{ date: "2026-05-01", top10: "4" }],
      newKeywords: [{ date: "2026-05-01", count: "2" }],
      newPages: [{ date: "2026-05-01", count: "6" }],
    });

    expect(result[0]).toMatchObject({
      keywordsTop1: 1,
      keywordsTop3: 2,
      keywordsTop10: 8,
      pagesTop10: 4,
      newKeywords: 2,
      newPages: 6,
    });
  });
});

describe("rankingPeriodReach", () => {
  it("builds summary numbers and deltas from current and previous totals", () => {
    const summary = rankingPeriodReach(
      {
        keywordsTop1: 4,
        keywordsTop3: 12,
        keywordsTop10: 40,
        pagesTop10: 9,
        keywordsTotal: 90,
        pagesTotal: 21,
        newKeywords: 7,
        newPages: 5,
      },
      {
        keywordsTop1: 2,
        keywordsTop3: 15,
        keywordsTop10: 30,
        pagesTop10: 9,
        keywordsTotal: 80,
        pagesTotal: 25,
        newKeywords: 3,
        newPages: 8,
      },
    );

    expect(summary).toEqual({
      keywordsTotal: 90,
      keywordsDelta: 10,
      pagesTotal: 21,
      pagesDelta: -4,
      keywordsTop1Total: 4,
      keywordsTop1Delta: 2,
      keywordsTop3Total: 12,
      keywordsTop3Delta: -3,
      keywordsTop10Total: 40,
      keywordsTop10Delta: 10,
      pagesTop10Total: 9,
      pagesTop10Delta: 0,
      newKeywordsTotal: 7,
      newKeywordsDelta: 4,
      newPagesTotal: 5,
      newPagesDelta: -3,
    });
  });

  it("coerces unknown totals to numbers", () => {
    const summary = rankingPeriodReach(
      {
        keywordsTop1: "4",
        keywordsTop3: "12",
        keywordsTop10: "40",
        pagesTop10: "9",
        keywordsTotal: "90",
        pagesTotal: "21",
        newKeywords: "7",
        newPages: "3",
      },
      {
        keywordsTop1: "2",
        keywordsTop3: "12",
        keywordsTop10: "40",
        pagesTop10: "9",
        keywordsTotal: "90",
        pagesTotal: "21",
        newKeywords: "7",
        newPages: "3",
      },
    );

    expect(summary.keywordsTop1Total).toBe(4);
    expect(summary.keywordsTop1Delta).toBe(2);
  });
});
