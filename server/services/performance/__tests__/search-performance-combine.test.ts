import { describe, expect, it } from "vitest";

import {
  buildWeeklyPoints,
  combineBestPosition,
  combineListMetrics,
  combineNewCount,
  mergeDailyTraffic,
  mergeKeyStats,
  unionReach,
  weeklyBucketCounts,
  type KeyStat,
} from "#server/services/performance/search-performance-combine";

const stat = (
  key: string,
  bestPosition: number | null,
  impressions: number,
  clicks = 0,
): KeyStat => ({
  key,
  clicks,
  impressions,
  bestPosition,
  impressionPosition: bestPosition,
});

const normalize = (key: string) => key.trim().toLowerCase() || null;

describe("mergeKeyStats", () => {
  it("merges rows that normalize to one key", () => {
    const merged = mergeKeyStats(
      [
        {
          key: "Alpha",
          clicks: 1,
          impressions: 10,
          bestPosition: 4,
          impressionPosition: 4,
        },
        {
          key: "alpha ",
          clicks: 2,
          impressions: 30,
          bestPosition: 2,
          impressionPosition: 6,
        },
      ],
      normalize,
    );
    expect(merged.size).toBe(1);
    const alpha = merged.get("alpha")!;
    expect(alpha.clicks).toBe(3);
    expect(alpha.impressions).toBe(40);
    expect(alpha.bestPosition).toBe(2);
    expect(alpha.impressionPosition).toBeCloseTo((4 * 10 + 6 * 30) / 40);
  });

  it("skips keys that cannot be normalized and empty positions", () => {
    const merged = mergeKeyStats(
      [
        {
          key: " ",
          clicks: 1,
          impressions: 1,
          bestPosition: 1,
          impressionPosition: 1,
        },
        {
          key: "beta",
          clicks: 0,
          impressions: 5,
          bestPosition: null,
          impressionPosition: null,
        },
      ],
      normalize,
    );
    expect([...merged.keys()]).toEqual(["beta"]);
    expect(merged.get("beta")!.bestPosition).toBeNull();
  });
});

describe("combineBestPosition", () => {
  it("weights both sources by their impressions", () => {
    expect(
      combineBestPosition(
        { bestPosition: 2, impressions: 100 },
        { bestPosition: 8, impressions: 100 },
      ),
    ).toBe(5);
    expect(
      combineBestPosition(
        { bestPosition: 2, impressions: 300 },
        { bestPosition: 10, impressions: 100 },
      ),
    ).toBe(4);
  });

  it("falls back to the side that has a position", () => {
    expect(
      combineBestPosition(undefined, { bestPosition: 7, impressions: 0 }),
    ).toBe(7);
    expect(
      combineBestPosition(
        { bestPosition: null, impressions: 50 },
        { bestPosition: 3, impressions: 10 },
      ),
    ).toBe(3);
    expect(combineBestPosition(undefined, undefined)).toBeNull();
  });
});

describe("unionReach", () => {
  it("counts a Bing-only key once and puts it in its bucket", () => {
    const result = unionReach(
      { top1: 1, top3: 2, top10: 3, total: 10 },
      new Map(),
      new Map([["new", stat("new", 2, 40)]]),
    );
    expect(result).toEqual({ top1: 1, top3: 3, top10: 4, total: 11 });
  });

  it("does not count a shared key twice and moves it to the combined bucket", () => {
    // Google: position 1 (top 1, top 3, top 10). Bing: position 9. Equal
    // weights give 5, so the key leaves top 1 and top 3, stays in top 10.
    const result = unionReach(
      { top1: 1, top3: 1, top10: 1, total: 1 },
      new Map([["shared", stat("shared", 1, 100)]]),
      new Map([["shared", stat("shared", 9, 100)]]),
    );
    expect(result).toEqual({ top1: 0, top3: 0, top10: 1, total: 1 });
  });

  it("lets a good Bing position lift a Google key out of the long tail", () => {
    const result = unionReach(
      { top1: 0, top3: 0, top10: 0, total: 1 },
      new Map([["tail", stat("tail", 14, 10)]]),
      new Map([["tail", stat("tail", 2, 90)]]),
    );
    // (14 * 10 + 2 * 90) / 100 = 3.2
    expect(result).toEqual({ top1: 0, top3: 0, top10: 1, total: 1 });
  });

  it("is the Bing count alone when Google has nothing", () => {
    const result = unionReach(
      { top1: 0, top3: 0, top10: 0, total: 0 },
      new Map(),
      new Map([
        ["a", stat("a", 1, 10)],
        ["b", stat("b", 12, 10)],
      ]),
    );
    expect(result).toEqual({ top1: 1, top3: 1, top10: 1, total: 2 });
  });
});

describe("combineNewCount", () => {
  const base = {
    window: { start: "2026-11-01", end: "2026-11-30" },
    bingWindow: { from: "2026-11-01", to: "2026-11-24" },
    bingHasEarlier: true,
  };

  it("keeps Google's count when Bing adds nothing", () => {
    expect(
      combineNewCount({
        ...base,
        googleNew: 5,
        bingFirst: new Map(),
        googleFirst: new Map(),
      }),
    ).toBe(5);
  });

  it("adds a key that is new in Bing and unknown to Google", () => {
    expect(
      combineNewCount({
        ...base,
        googleNew: 5,
        bingFirst: new Map([["k", "2026-11-14"]]),
        googleFirst: new Map(),
      }),
    ).toBe(6);
  });

  it("counts a key once when both sources saw it first inside the window", () => {
    expect(
      combineNewCount({
        ...base,
        googleNew: 5,
        bingFirst: new Map([["k", "2026-11-14"]]),
        googleFirst: new Map([["k", "2026-11-10"]]),
      }),
    ).toBe(5);
  });

  it("drops a Google-new key that Bing saw before the window", () => {
    expect(
      combineNewCount({
        ...base,
        googleNew: 5,
        bingFirst: new Map([["k", "2026-10-10"]]),
        googleFirst: new Map([["k", "2026-11-10"]]),
      }),
    ).toBe(4);
  });

  it("does not add a Bing-new key that Google saw before the window", () => {
    expect(
      combineNewCount({
        ...base,
        googleNew: 5,
        bingFirst: new Map([["k", "2026-11-14"]]),
        googleFirst: new Map([["k", "2026-09-01"]]),
      }),
    ).toBe(5);
  });

  it("adds a Bing-new key that Google only saw after the window", () => {
    expect(
      combineNewCount({
        ...base,
        googleNew: 0,
        bingFirst: new Map([["k", "2026-11-14"]]),
        googleFirst: new Map([["k", "2026-12-05"]]),
      }),
    ).toBe(1);
  });

  it("ignores Bing's first weeks when Bing has no data before the window", () => {
    expect(
      combineNewCount({
        ...base,
        bingHasEarlier: false,
        googleNew: 2,
        bingFirst: new Map([["k", "2026-11-14"]]),
        googleFirst: new Map(),
      }),
    ).toBe(2);
  });
});

describe("weeklyBucketCounts", () => {
  it("combines both sources per week and key", () => {
    const counts = weeklyBucketCounts(
      [
        { anchor: "2026-11-07", key: "a", position: 1, impressions: 100 },
        { anchor: "2026-11-07", key: "b", position: 20, impressions: 10 },
        { anchor: "2026-11-14", key: "a", position: 4, impressions: 50 },
      ],
      [
        { anchor: "2026-11-07", key: "a", position: 9, impressions: 100 },
        { anchor: "2026-11-07", key: "b", position: 2, impressions: 90 },
        { anchor: "2026-11-07", key: "c", position: 1, impressions: 5 },
      ],
    );
    // a: (1+9)/2 = 5 (top 10). b: (20*10 + 2*90)/100 = 3.8 (top 10).
    // c: 1 (top 1, 3, 10).
    expect(counts.get("2026-11-07")).toEqual({ top1: 1, top3: 1, top10: 3 });
    expect(counts.get("2026-11-14")).toEqual({ top1: 0, top3: 0, top10: 1 });
  });
});

describe("mergeDailyTraffic", () => {
  it("sums both sources per date and derives the CTR from the sums", () => {
    const merged = mergeDailyTraffic(
      [
        { date: "2026-11-02", clicks: 10, impressions: 100 },
        { date: "2026-11-01", clicks: 1, impressions: 10 },
      ],
      [
        { date: "2026-11-02", clicks: 10, impressions: 300 },
        { date: "2026-11-03", clicks: 0, impressions: 0 },
      ],
    );
    expect(merged.map((point) => point.date)).toEqual([
      "2026-11-01",
      "2026-11-02",
      "2026-11-03",
    ]);
    expect(merged[1]).toMatchObject({
      clicks: 20,
      impressions: 400,
      ctr: 0.05,
      position: 0,
    });
    expect(merged[2]!.ctr).toBe(0);
  });
});

describe("buildWeeklyPoints", () => {
  it("aggregates both sources to the Bing weeks", () => {
    const points = buildWeeklyPoints({
      anchors: ["2026-11-07"],
      googleDaily: [
        {
          date: "2026-11-07",
          clicks: 10,
          impressions: 100,
          position: 2,
          newKeywords: 1,
          newPages: 0,
        },
        {
          date: "2026-11-13",
          clicks: 5,
          impressions: 100,
          position: 4,
          newKeywords: 0,
          newPages: 0,
        },
        // Outside the week.
        {
          date: "2026-11-14",
          clicks: 999,
          impressions: 999,
          position: 1,
          newKeywords: 0,
          newPages: 0,
        },
      ],
      bingDaily: [
        { date: "2026-11-08", clicks: 5, impressions: 200 },
        { date: "2026-11-20", clicks: 7, impressions: 7 },
      ],
      bingWeekTotals: new Map([
        ["2026-11-07", { impressions: 200, position: 9 }],
      ]),
      keywordBuckets: new Map([["2026-11-07", { top1: 1, top3: 2, top10: 3 }]]),
      pageBuckets: new Map([["2026-11-07", { top1: 0, top3: 0, top10: 4 }]]),
      newKeywords: new Map([["2026-11-07", 2]]),
      newPages: new Map(),
    });
    expect(points).toEqual([
      {
        date: "2026-11-07",
        clicks: 20,
        impressions: 400,
        ctr: 0.05,
        // Google 3 over 200 impressions, Bing 9 over 200.
        position: 6,
        keywordsTop1: 1,
        keywordsTop3: 2,
        keywordsTop10: 3,
        pagesTop10: 4,
        newKeywords: 2,
        newPages: 0,
      },
    ]);
  });

  it("gives a Bing-only week its own position", () => {
    const [point] = buildWeeklyPoints({
      anchors: ["2026-11-07"],
      googleDaily: [],
      bingDaily: [{ date: "2026-11-09", clicks: 2, impressions: 20 }],
      bingWeekTotals: new Map([
        ["2026-11-07", { impressions: 20, position: 3.456 }],
      ]),
      keywordBuckets: new Map(),
      pageBuckets: new Map(),
      newKeywords: new Map(),
      newPages: new Map(),
    });
    expect(point!.position).toBe(3.46);
    expect(point!.clicks).toBe(2);
  });
});

describe("combineListMetrics", () => {
  it("sums, weights the position and the change by impressions", () => {
    const combined = combineListMetrics(
      { clicks: 10, impressions: 100, position: 2, change: 1 },
      { clicks: 5, impressions: 300, position: 6, change: -1 },
    );
    expect(combined).toEqual({
      clicks: 15,
      impressions: 400,
      position: 5,
      change: -0.5,
    });
  });

  it("uses the one source that is there", () => {
    expect(
      combineListMetrics(null, {
        clicks: 5,
        impressions: 10,
        position: 4,
        change: null,
      }),
    ).toEqual({ clicks: 5, impressions: 10, position: 4, change: null });
  });
});
