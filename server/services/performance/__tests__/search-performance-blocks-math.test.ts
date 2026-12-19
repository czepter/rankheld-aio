import { describe, expect, it } from "vitest";

import {
  addBingWeekRow,
  addGoogleDay,
  addTo,
  bucketOf,
  chanceRows,
  chanceRowsAgainst,
  emptyBuckets,
  emptySegmentSums,
  mergeBuckets,
  rankChanges,
  statOf,
  statPosition,
  toSegment,
  type StatMap,
  type WindowStat,
} from "#server/services/performance/search-performance-blocks-math";

const stat = (
  clicks: number,
  impressions: number,
  position: number | null = 5,
): WindowStat => statOf({ clicks, impressions, position });

const map = (entries: Record<string, WindowStat>): StatMap =>
  new Map(Object.entries(entries));

describe("rankChanges", () => {
  it("ranks gains and losses by clicks, then impressions, then text", () => {
    const now = map({
      a: stat(10, 100),
      b: stat(10, 200),
      c: stat(10, 100),
      d: stat(1, 10),
    });
    const before = map({
      a: stat(0, 0),
      b: stat(0, 0),
      c: stat(0, 0),
      d: stat(9, 90),
      e: stat(4, 40),
    });
    const rows = rankChanges(now, before, new Map(), 5);
    const gained = rows.filter((row) => row.bucket === "gained");
    const lost = rows.filter((row) => row.bucket === "lost");
    /* b beats a and c on impressions, a beats c on text. */
    expect(gained.map((row) => row.item)).toEqual(["b", "a", "c"]);
    expect(lost.map((row) => row.item)).toEqual(["d", "e"]);
  });

  it("marks an item in one window only", () => {
    const rows = rankChanges(
      map({ fresh: stat(5, 50), kept: stat(6, 60) }),
      map({ gone: stat(7, 70), kept: stat(2, 20) }),
      new Map(),
      5,
    );
    const state = Object.fromEntries(rows.map((row) => [row.item, row.state]));
    expect(state).toEqual({
      fresh: "new",
      kept: "existing",
      gone: "dropped",
    });
    const gone = rows.find((row) => row.item === "gone")!;
    expect(gone.clicksNow).toBe(0);
    expect(gone.clicksBefore).toBe(7);
    expect(gone.positionNow).toBeNull();
  });

  it("cuts each side at the limit and skips unchanged items", () => {
    const now = map(
      Object.fromEntries(
        Array.from({ length: 8 }, (_, i) => [`k${i}`, stat(i + 1, 10)]),
      ),
    );
    const before = map({ k0: stat(1, 10), k1: stat(2, 10) });
    const rows = rankChanges(now, before, new Map(), 5);
    /* k0 and k1 did not move. */
    expect(rows.map((row) => row.item)).toEqual(["k7", "k6", "k5", "k4", "k3"]);
  });

  it("adds both sources of a key before it ranks", () => {
    const now: StatMap = new Map();
    addTo(now, "x", stat(3, 30));
    addTo(now, "x", stat(4, 70));
    const rows = rankChanges(now, new Map(), new Map(), 5);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.clicksNow).toBe(7);
    expect(rows[0]!.impressionsNow).toBe(100);
  });

  it("uses the identity for the shown text and page id", () => {
    const rows = rankChanges(
      map({ k: stat(1, 1) }),
      new Map(),
      new Map([["k", { item: "https://x.de/K", pageId: 9 }]]),
      5,
    );
    expect(rows[0]!.item).toBe("https://x.de/K");
    expect(rows[0]!.pageId).toBe(9);
  });
});

describe("window stats", () => {
  it("weights positions by impressions, at least 1", () => {
    const merged = [stat(0, 100, 2), stat(0, 300, 6)].reduce((a, b) => ({
      clicks: a.clicks + b.clicks,
      impressions: a.impressions + b.impressions,
      positionTotal: a.positionTotal + b.positionTotal,
      positionWeight: a.positionWeight + b.positionWeight,
    }));
    expect(statPosition(merged)).toBe(5);
    expect(statPosition(stat(1, 0, null))).toBeNull();
  });
});

describe("buckets", () => {
  it("cuts at 3, 10, 20 and 50", () => {
    expect([1, 3, 3.1, 10, 10.1, 20, 20.1, 50, 50.1].map(bucketOf)).toEqual([
      "top3",
      "top3",
      "top4to10",
      "top4to10",
      "top11to20",
      "top11to20",
      "top21to50",
      "top21to50",
      "top51plus",
    ]);
  });

  it("moves a shared key to the bucket of its combined position", () => {
    const google = emptyBuckets();
    google.top11to20 = { queries: 1, clicks: 2, impressions: 100 };
    const merged = mergeBuckets(
      google,
      new Map([
        ["k", [{ query: "k", clicks: 2, impressions: 100, position: 12 }]],
      ]),
      /* Bing: position 2 with 300 impressions pulls the mean to 4.5. */
      new Map([["k", stat(5, 300, 2)]]),
    );
    expect(merged.top11to20.queries).toBe(0);
    expect(merged.top11to20.impressions).toBe(0);
    expect(merged.top4to10).toEqual({
      queries: 1,
      clicks: 7,
      impressions: 400,
    });
  });

  it("adds a Bing-only key and ignores one without impressions", () => {
    const merged = mergeBuckets(
      emptyBuckets(),
      new Map(),
      new Map([
        ["a", stat(1, 10, 2)],
        ["b", stat(0, 0, null)],
      ]),
    );
    expect(merged.top3.queries).toBe(1);
    expect(
      Object.values(merged).reduce((sum, bucket) => sum + bucket.queries, 0),
    ).toBe(1);
  });
});

describe("chanceRows", () => {
  const query = (
    name: string,
    clicks: number,
    impressions: number,
    p: number,
  ) => ({
    query: name,
    stat: stat(clicks, impressions, p),
  });

  it("keeps page-one queries below the mean CTR of their bucket", () => {
    const rows = chanceRows(
      [
        query("good", 50, 100, 5),
        query("weak", 1, 400, 6),
        query("weaker", 0, 200, 7),
        query("far", 0, 900, 30),
      ],
      25,
    );
    /* Mean CTR of the bucket 4 to 10: (0.5 + 0.0025 + 0) / 3. */
    expect(rows.map((row) => row.query)).toEqual(["weak", "weaker"]);
    expect(rows[0]!.bucketCtr).toBeCloseTo((0.5 + 0.0025) / 3, 6);
    expect(rows[0]!.ctr).toBeCloseTo(0.0025, 6);
  });

  it("benchmarks each bucket on its own and cuts at the limit", () => {
    const rows = chanceRows(
      [
        query("top-a", 30, 100, 1),
        query("top-b", 4, 200, 2),
        query("mid-a", 10, 100, 8),
        query("mid-b", 9, 100, 9),
      ],
      1,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.query).toBe("top-b");
  });
});

describe("brand split sums", () => {
  it("weights the weekly Bing position by impressions", () => {
    const sums = emptySegmentSums();
    addBingWeekRow(sums, { clicks: 1, impressions: 100, position: 2 });
    addBingWeekRow(sums, { clicks: 1, impressions: 300, position: 6 });
    addBingWeekRow(sums, { clicks: 0, impressions: 0, position: null });
    expect(toSegment(sums)).toEqual({
      clicks: 2,
      impressions: 400,
      position: 5,
    });
  });

  it("adds the Google rollup to the same week", () => {
    const sums = emptySegmentSums();
    addBingWeekRow(sums, { clicks: 1, impressions: 100, position: 2 });
    addGoogleDay(sums, { clicks: 3, impressions: 100, positionWeight: 600 });
    expect(toSegment(sums)).toEqual({
      clicks: 4,
      impressions: 200,
      position: 4,
    });
  });

  it("has no position without impressions", () => {
    expect(toSegment(emptySegmentSums()).position).toBeNull();
  });
});

describe("chanceRowsAgainst", () => {
  it("compares against means worked out over a larger set", () => {
    const queries = [{ query: "a", stat: stat(1, 100, 2) }];
    const rows = chanceRowsAgainst(queries, new Map([["top3", 0.05]]), 25);
    expect(rows.map((row) => row.query)).toEqual(["a"]);
    expect(
      chanceRowsAgainst(queries, new Map([["top3", 0.005]]), 25),
    ).toEqual([]);
  });
});
