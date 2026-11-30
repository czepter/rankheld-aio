import { describe, expect, it } from "vitest";
import { buildRankHistoryPoints } from "#server/services/serp/ranking-shapes";

const day = (
  date: string,
  rank: number | null,
  urls: string[],
  features: string[] = [],
) => ({
  date,
  rank,
  items: urls.map((url, index) => ({
    rank: index + 1,
    url,
    domain: new URL(url).hostname,
    title: url,
  })),
  featureCount: features.length,
});

describe("buildRankHistoryPoints", () => {
  it("counts only tracked competitors that stood on the SERP that day", () => {
    const points = buildRankHistoryPoints({
      days: [
        day("2026-08-03", 4, ["https://a.de/x", "https://b.de/y"]),
        day("2026-08-04", 4, ["https://a.de/x"]),
      ],
      clicksByDate: new Map(),
      trackedCompetitors: [
        { domain: "a.de", label: null },
        { domain: "b.de", label: null },
        { domain: "c.de", label: null },
      ],
      volumeByMonth: new Map(),
      windowSize: 7,
    });

    expect(points[0]?.competitorsPresent).toBe(2);
    expect(points[1]?.competitorsPresent).toBe(1);
  });

  it("names each tracked competitor's best rank of the day, ranked ones only", () => {
    const points = buildRankHistoryPoints({
      days: [
        day("2026-08-03", 4, [
          "https://a.de/x",
          "https://www.b.de/y",
          "https://a.de/z",
        ]),
        day("2026-08-04", 4, ["https://other.de/x"]),
      ],
      clicksByDate: new Map(),
      trackedCompetitors: [
        { domain: "a.de", label: "A" },
        { domain: "b.de", label: null },
        { domain: "c.de", label: null },
      ],
      volumeByMonth: new Map(),
      windowSize: 7,
    });

    expect(points[0]?.competitorRanks).toEqual([
      { domain: "a.de", label: "A", rank: 1 },
      { domain: "b.de", label: null, rank: 2 },
    ]);
    expect(points[1]?.competitorRanks).toEqual([]);
  });

  it("omits competitor ranks entirely when no competitor is tracked", () => {
    const points = buildRankHistoryPoints({
      days: [day("2026-08-03", 4, ["https://a.de/x"])],
      clicksByDate: new Map(),
      trackedCompetitors: [],
      volumeByMonth: new Map(),
      windowSize: 7,
    });

    expect(points[0]).not.toHaveProperty("competitorRanks");
  });

  it("leaves SERP movement null on the first day, with no predecessor to compare against", () => {
    const points = buildRankHistoryPoints({
      days: [
        day("2026-08-03", 4, ["https://a.de/x"]),
        day("2026-08-04", 4, ["https://b.de/y"]),
      ],
      clicksByDate: new Map(),
      trackedCompetitors: [],
      volumeByMonth: new Map(),
      windowSize: 7,
    });

    expect(points[0]?.serpMovement).toBeNull();
    // a.de/x left, b.de/y entered
    expect(points[1]?.serpMovement).toBe(2);
  });

  it("spreads a month's search volume across every day of that month", () => {
    const points = buildRankHistoryPoints({
      days: [
        day("2026-07-31", 4, []),
        day("2026-08-01", 4, []),
        day("2026-08-02", 4, []),
      ],
      clicksByDate: new Map(),
      trackedCompetitors: [],
      volumeByMonth: new Map([["2026-08", 30]]),
      windowSize: 7,
    });

    expect(points[0]?.searchVolume).toBeNull();
    expect(points[1]?.searchVolume).toBe(30);
    expect(points[2]?.searchVolume).toBe(30);
  });

  it("falls back to the keyword's headline volume for months the breakdown does not cover", () => {
    // DataForSEO's monthly_searches lags the current month, so without this
    // the SUCHVOLUMEN tile shows a number while its chart draws nothing.
    const points = buildRankHistoryPoints({
      days: [day("2026-06-30", 4, []), day("2026-08-02", 4, [])],
      clicksByDate: new Map(),
      trackedCompetitors: [],
      volumeByMonth: new Map([["2026-06", 90]]),
      fallbackSearchVolume: 30,
      windowSize: 7,
    });

    expect(points[0]?.searchVolume).toBe(90);
    expect(points[1]?.searchVolume).toBe(30);
  });

  it("keeps GSC clicks null on days GSC reported nothing", () => {
    const points = buildRankHistoryPoints({
      days: [day("2026-08-03", 4, []), day("2026-08-04", 4, [])],
      clicksByDate: new Map([["2026-08-03", 0]]),
      trackedCompetitors: [],
      volumeByMonth: new Map(),
      windowSize: 7,
    });

    // 0 is a real reported value; absence is not the same thing.
    expect(points[0]?.gscClicks).toBe(0);
    expect(points[1]?.gscClicks).toBeNull();
  });

  it("fills the rolling fields once the window is complete", () => {
    const points = buildRankHistoryPoints({
      days: [
        day("2026-08-01", 10, []),
        day("2026-08-02", 20, []),
        day("2026-08-03", 30, []),
      ],
      clicksByDate: new Map(),
      trackedCompetitors: [],
      volumeByMonth: new Map(),
      windowSize: 3,
    });

    expect(points[0]?.avgRankRolling).toBeNull();
    expect(points[2]).toMatchObject({
      avgRankRolling: 20,
      bestRankRolling: 10,
      worstRankRolling: 30,
      rankRangeRolling: 20,
    });
  });

  it("derives the first returned day from warm-up days that fall before it", () => {
    // The caller fetches `windowSize - 1` days before the requested range so
    // the rolling fields and serpMovement have the predecessors they need,
    // then trims the warm-up back off with `fromDate`.
    const points = buildRankHistoryPoints({
      days: [
        day("2026-07-28", 16, ["https://a.de/x"]),
        day("2026-07-29", 17, ["https://a.de/x"]),
        day("2026-07-30", 18, ["https://a.de/x"]),
        day("2026-07-31", 19, ["https://a.de/x"]),
        day("2026-08-01", 20, ["https://a.de/x"]),
        day("2026-08-02", 21, ["https://a.de/x"]),
        day("2026-08-03", 22, ["https://b.de/y"]),
        day("2026-08-04", 23, ["https://b.de/y"]),
      ],
      clicksByDate: new Map(),
      trackedCompetitors: [],
      volumeByMonth: new Map(),
      windowSize: 7,
      fromDate: "2026-08-03",
    });

    expect(points.map((point) => point.date)).toEqual([
      "2026-08-03",
      "2026-08-04",
    ]);
    expect(points[0]).toMatchObject({
      avgRankRolling: 19,
      bestRankRolling: 16,
      worstRankRolling: 22,
      rankRangeRolling: 6,
      // a.de/x left, b.de/y entered — needs 2026-08-02 as predecessor.
      serpMovement: 2,
    });
  });

  it("never fills the rolling window from weekly-spaced measurements alone, since rollingRankWindows counts array position not calendar days", () => {
    // Seven measurements, one per week, span ~49 calendar days. Feeding
    // rollingRankWindows one slot per MEASUREMENT would treat these seven
    // rows as "7 days" and fill the window at the 7th row — wrong, because
    // the calendar days in between were never actually measured.
    const points = buildRankHistoryPoints({
      days: [
        day("2026-06-15", 10, []),
        day("2026-06-22", 11, []),
        day("2026-06-29", 12, []),
        day("2026-07-06", 13, []),
        day("2026-07-13", 14, []),
        day("2026-07-20", 15, []),
        day("2026-07-27", 16, []),
      ],
      clicksByDate: new Map(),
      trackedCompetitors: [],
      volumeByMonth: new Map(),
      windowSize: 7,
    });

    for (const point of points) {
      expect(point.avgRankRolling).toBeNull();
      expect(point.bestRankRolling).toBeNull();
      expect(point.worstRankRolling).toBeNull();
      expect(point.rankRangeRolling).toBeNull();
    }
  });

  it("voids the rolling window for the calendar days after a one-day gap until a full run without gaps has accumulated", () => {
    // Days 1-3 present, day 4 missing, days 5-10 present. With windowSize 3,
    // any window that would span the gap (the windows ending on days 4-6)
    // must stay null; the window fills again once three consecutive
    // gap-free measured days have accumulated (ending day 7).
    const points = buildRankHistoryPoints({
      days: [
        day("2026-08-01", 1, []),
        day("2026-08-02", 2, []),
        day("2026-08-03", 3, []),
        // 2026-08-04 missing
        day("2026-08-05", 5, []),
        day("2026-08-06", 6, []),
        day("2026-08-07", 7, []),
        day("2026-08-08", 8, []),
        day("2026-08-09", 9, []),
        day("2026-08-10", 10, []),
      ],
      clicksByDate: new Map(),
      trackedCompetitors: [],
      volumeByMonth: new Map(),
      windowSize: 3,
    });

    const byDate = new Map(points.map((point) => [point.date, point]));

    // The window ending 08-03 (08-01, 08-02, 08-03) is a full, gap-free
    // three-day run and fills normally.
    expect(byDate.get("2026-08-03")).toMatchObject({
      avgRankRolling: 2,
      bestRankRolling: 1,
      worstRankRolling: 3,
      rankRangeRolling: 2,
    });
    // The windows ending 08-05 and 08-06 both span the missing 08-04 and
    // must stay null.
    expect(byDate.get("2026-08-05")?.avgRankRolling).toBeNull();
    expect(byDate.get("2026-08-06")?.avgRankRolling).toBeNull();

    // 08-05, 08-06, 08-07 is a full three-day gap-free run: the window
    // ending 08-07 fills.
    expect(byDate.get("2026-08-07")).toMatchObject({
      avgRankRolling: 6,
      bestRankRolling: 5,
      worstRankRolling: 7,
      rankRangeRolling: 2,
    });
    expect(byDate.get("2026-08-10")).toMatchObject({
      avgRankRolling: 9,
      bestRankRolling: 8,
      worstRankRolling: 10,
      rankRangeRolling: 2,
    });
  });

  it("carries the per-day feature count straight through", () => {
    const points = buildRankHistoryPoints({
      days: [day("2026-08-03", 4, [], ["featured_snippet", "images"])],
      clicksByDate: new Map(),
      trackedCompetitors: [],
      volumeByMonth: new Map(),
      windowSize: 7,
    });

    expect(points[0]?.featureCount).toBe(2);
  });
});

describe("monthlySearchesByMonth", () => {
  it("indexes DataForSEO monthly entries by YYYY-MM", async () => {
    const { monthlySearchesByMonth } =
      await import("#server/services/serp/ranking-shapes");

    expect(
      monthlySearchesByMonth([
        { year: 2026, month: 8, searchVolume: 30 },
        { year: 2026, month: 12, searchVolume: 90 },
      ]),
    ).toEqual(
      new Map([
        ["2026-08", 30],
        ["2026-12", 90],
      ]),
    );
  });

  it("returns an empty map for rows written before the column existed", async () => {
    const { monthlySearchesByMonth } =
      await import("#server/services/serp/ranking-shapes");

    expect(monthlySearchesByMonth(null).size).toBe(0);
    expect(monthlySearchesByMonth(undefined).size).toBe(0);
  });
});
