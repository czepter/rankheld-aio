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
