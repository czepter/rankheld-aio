import { describe, expect, it } from "vitest";

import { positionRows, positionSeries } from "./overview-position";

const point = (date: string, avgPosition: number | null) => ({
  date,
  avgPosition,
  visibility: 0,
  coverage: 0,
});

const rank = (domain: string, own: boolean, label: string | null = null) => ({
  id: own ? null : domain,
  domain,
  label,
  own,
  rank: 0,
  visibility: 0,
  visibilityDelta: null,
  avgPosition: null,
  coveragePct: 0,
  overlapCount: null,
  rankedCount: 0,
  keywordCount: 0,
  compareSites: { compareSitesDays: 0, measuredDays: 0 },
});

const board = {
  ownDomain: "example.com",
  series: [
    {
      domain: "example.com",
      own: true,
      points: [point("2026-11-28", 12.4), point("2026-11-29", null)],
    },
    { domain: "near.de", own: false, points: [point("2026-11-29", 3)] },
    { domain: "strong.de", own: false, points: [point("2026-11-28", 9.8)] },
  ],
  // Ordered by visibility: strong.de leads although near.de ranks higher.
  ranking: [
    rank("example.com", true),
    rank("strong.de", false, "Strong"),
    rank("near.de", false),
  ],
};

describe("positionSeries", () => {
  it("pairs the own line with the most visible competitor", () => {
    const result = positionSeries(board);

    expect(result.competitor).toBe("Strong");
    expect(result.series.map((line) => [line.name, line.color])).toEqual([
      ["example.com", "blue"],
      ["Strong", "orange"],
    ]);
    // A gap stays null, it is not turned into zero.
    expect(result.series[0]!.points[1]!.value).toBeNull();
  });

  it("draws the own line alone without a competitor", () => {
    const result = positionSeries({
      ...board,
      series: board.series.slice(0, 1),
      ranking: board.ranking.slice(0, 1),
    });

    expect(result.competitor).toBeNull();
    expect(result.series).toHaveLength(1);
  });

  it("is empty without tracked keywords or without an answer", () => {
    const empty = { series: [], competitor: null };
    expect(positionSeries({ ...board, series: [], ranking: [] })).toEqual(
      empty,
    );
    expect(positionSeries(null)).toEqual(empty);
  });
});

describe("positionRows", () => {
  it("lists every measured day, newest first", () => {
    expect(positionRows(positionSeries(board).series)).toEqual([
      { date: "2026-11-29", own: null, competitor: null },
      { date: "2026-11-28", own: 12.4, competitor: 9.8 },
    ]);
  });
});
