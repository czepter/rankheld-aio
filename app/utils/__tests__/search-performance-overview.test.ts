import { describe, expect, it } from "vitest";
import { germanT } from "../../test/locale-t";
import { readFileSync } from "node:fs";
import {
  cardAnswer,
  cardSource,
  effectiveSource,
  performanceCardKpis,
  performanceExtras,
  performanceNoticeKey,
  performanceStrip,
  stackedClicks,
  type PerformanceOverview,
} from "../search-performance-overview";

const window = { startDate: "2026-12-01", endDate: "2026-12-03" };

const day = (date: string, clicks: number, impressions = clicks * 10) => ({
  date,
  clicks,
  impressions,
  ctr: 0.1,
  position: 0,
  keywordsTop1: 0,
  keywordsTop3: 0,
  keywordsTop10: 0,
  pagesTop10: 0,
  newKeywords: 0,
  newPages: 0,
});

const answer = (
  patch: Partial<PerformanceOverview> = {},
): PerformanceOverview =>
  ({
    totalClicks: 30,
    queryClicks: 30,
    anonymizedQueryClicks: 0,
    unattributedPageClicks: 0,
    totalImpressions: 300,
    avgCtr: 0.1,
    avgPosition: 7.5,
    clicksDeltaPercent: 10,
    impressionsDeltaPercent: 5,
    ctrDeltaPoints: 0.1,
    positionDelta: 0.5,
    keywordsTotal: 9,
    keywordsDelta: 1,
    pagesTotal: 4,
    pagesDelta: 0,
    keywordsTop1Total: 1,
    keywordsTop1Delta: 0,
    keywordsTop3Total: 2,
    keywordsTop3Delta: 0,
    keywordsTop10Total: 3,
    keywordsTop10Delta: 1,
    pagesTop10Total: 2,
    pagesTop10Delta: 0,
    newKeywordsTotal: 1,
    newKeywordsDelta: 0,
    newPagesTotal: 0,
    newPagesDelta: 0,
    topQueries: [],
    topPages: [],
    trend: [day("2026-12-01", 10), day("2026-12-02", 20)],
    source: "all",
    trendWeekly: [
      { ...day("2026-11-23", 5), position: 8, keywordsTop10: 2, pagesTop10: 1 },
      { ...day("2026-11-30", 9), position: 7, keywordsTop10: 3, pagesTop10: 2 },
    ],
    ...patch,
  }) as PerformanceOverview;

describe("the strips", () => {
  it("fill the same twelve tiles for every source", () => {
    for (const source of ["bing", "all"] as const) {
      const data = answer({ source });
      const first = performanceStrip(germanT, "ready", data, window, "de");
      const second = performanceExtras(germanT, data, window, "de");
      expect(first.map((kpi) => kpi.key)).toEqual([
        "clicks",
        "impressions",
        "ctr",
        "position",
        "queriesTop10",
      ]);
      expect(second).toHaveLength(7);
    }
  });

  it("draws clicks daily and position and counts weekly when Bing is in", () => {
    const data = answer();
    const [clicks, , , position, top10] = performanceStrip(
      germanT,
      "ready",
      data,
      window,
      "de",
    );
    expect(clicks!.spark).toEqual([10, 20, null]);
    expect(position!.spark).toEqual([8, 7]);
    expect(top10!.spark).toEqual([2, 3]);
    expect(
      performanceExtras(germanT, data, window, "de").find(
        (kpi) => kpi.key === "pagesTop10",
      )!.spark,
    ).toEqual([1, 2]);
  });

  it("draws no weekly line from a single week", () => {
    const data = answer({ trendWeekly: [answer().trendWeekly![0]!] });
    const position = performanceStrip(germanT, "ready", data, window, "de")[3]!;
    expect(position.spark).toBeUndefined();
  });

  it("keeps the daily series for Google", () => {
    const data = answer({ source: undefined, trendWeekly: undefined });
    const position = performanceStrip(germanT, "ready", data, window, "de")[3]!;
    expect(position.spark).toHaveLength(3);
  });

  it("gives the project card weekly positions with Bing in", () => {
    const kpis = performanceCardKpis(germanT, answer(), window);
    expect(kpis.map((kpi) => kpi.key)).toEqual([
      "clicks",
      "impressions",
      "ctr",
      "position",
    ]);
    expect(kpis[3]!.spark).toEqual([8, 7]);
  });
});

describe("stacked clicks", () => {
  it("puts Google below Bing, one stack per day, a missing day as 0", () => {
    const data = answer({
      trendBySource: {
        google: [day("2026-12-01", 7), day("2026-12-03", 2)],
        bing: [day("2026-12-01", 3)],
      },
    });
    const days = stackedClicks(data, window, "de", {
      google: "Google",
      bing: "Bing",
    });
    expect(days.map((entry) => entry.values)).toEqual([
      [7, 3],
      [0, 0],
      [2, 0],
    ]);
    expect(days[0]!.text).toContain("Google 7");
    expect(days[0]!.text).toContain("Bing 3");
  });

  it("is empty without the split", () => {
    expect(
      stackedClicks(answer(), window, "de", { google: "G", bing: "B" }),
    ).toEqual([]);
  });
});

describe("which source is drawn", () => {
  it("keeps the chosen source while loading and for Bing figures", () => {
    expect(
      effectiveSource({ requested: "all", answer: null, failed: false }),
    ).toBe("all");
    expect(
      effectiveSource({
        requested: "bing",
        answer: answer({ source: "bing" }),
        failed: false,
      }),
    ).toBe("bing");
  });

  it("reads Google after a failure or a server fallback", () => {
    expect(
      effectiveSource({ requested: "all", answer: null, failed: true }),
    ).toBe("google");
    expect(
      effectiveSource({
        requested: "all",
        answer: answer({ source: "google" }),
        failed: false,
      }),
    ).toBe("google");
    expect(
      effectiveSource({ requested: "google", answer: null, failed: false }),
    ).toBe("google");
  });

  it("names why Bing is missing", () => {
    expect(
      performanceNoticeKey({ requested: "google", failed: true, answer: null }),
    ).toBeNull();
    expect(
      performanceNoticeKey({ requested: "all", failed: true, answer: null }),
    ).toBe("searchPerformance.bingFailed");
    expect(
      performanceNoticeKey({
        requested: "all",
        failed: false,
        answer: answer({
          bing: {
            connected: true,
            reauthRequired: false,
            bingExcludedReason: "country_filter",
            weeks: { from: null, to: null, droppedPartial: 0 },
          },
        }),
      }),
    ).toBe("searchPerformance.bingFilterHidden");
  });
});

describe("the dashboard card source", () => {
  const ok = { connected: true, gate: "ok" };

  it("asks for nothing of Bing without a usable Bing site", () => {
    for (const bing of [
      null,
      undefined,
      { connected: false, gate: "ok" },
      { connected: true, gate: "reauth" },
    ]) {
      expect(cardSource({ bing, gscConnected: true })).toBeNull();
    }
  });

  it("combines with Google, or reads Bing alone without Search Console", () => {
    expect(cardSource({ bing: ok, gscConnected: true })).toBe("all");
    expect(cardSource({ bing: ok, gscConnected: false })).toBe("bing");
  });

  it("keeps the Google figures when the request fails or answers Google", () => {
    const both = answer({ source: "all" });
    expect(cardAnswer({ source: "all", answer: both, failed: false })).toBe(
      both,
    );
    expect(
      cardAnswer({ source: "all", answer: both, failed: true }),
    ).toBeNull();
    expect(
      cardAnswer({ source: "all", answer: null, failed: false }),
    ).toBeNull();
    expect(
      cardAnswer({
        source: "all",
        answer: answer({ source: "google" }),
        failed: false,
      }),
    ).toBeNull();
    expect(
      cardAnswer({ source: null, answer: both, failed: false }),
    ).toBeNull();
  });

  it("asks in the browser only, so the first paint never waits for Bing", () => {
    const composable = readFileSync(
      "app/composables/useSearchPerformanceOverview.ts",
      "utf8",
    );
    expect(composable).toContain("server: false");
  });
});
