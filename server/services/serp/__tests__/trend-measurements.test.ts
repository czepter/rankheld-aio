/* eslint-disable import/first -- Vitest hoisted mocks must be declared before importing the module under test. */
import { describe, expect, it, vi } from "vitest";

vi.mock("#server/db", () => ({ db: {} }));

import { withStoredOwn } from "#server/test/own-position-rows";
import { buildSerpTrend, lastComparableValue, latestDayDeltas } from "../trend";

const DOMAIN = "example.com";
const hit = (rank: number) => [
  { rank, url: `https://example.com/p${rank}`, domain: DOMAIN, title: "t" },
];
const miss = [
  { rank: 1, url: "https://other.com", domain: "other.com", title: "o" },
];

const ranking = (serpKeywordId: number, date: string, items: unknown) =>
  withStoredOwn([{ serpKeywordId, date, items }], DOMAIN)[0]!;
const measurement = (
  serpKeywordId: number,
  date: string,
  status: string,
  depthFetched: number | null = 20,
  depthRequested: number | null = status === "partial" ? 30 : depthFetched,
) => ({ serpKeywordId, date, status, depthRequested, depthFetched });

describe("buildSerpTrend", () => {
  it("counts ok measurements and reports the reached depth", () => {
    const trend = buildSerpTrend({
      measurementDepth: 50,
      rows: [ranking(1, "2026-10-01", hit(3)), ranking(2, "2026-10-01", miss)],
      measurements: [
        measurement(1, "2026-10-01", "ok", 20),
        measurement(2, "2026-10-01", "ok", 20),
      ],
    });
    expect(trend).toHaveLength(1);
    expect(trend[0]).toMatchObject({
      trackedCount: 2,
      rankingCount: 1,
      top3: 1,
      unitCount: 2,
      incompleteCount: 0,
      unknownCount: 0,
      measuredDepth: 20,
    });
  });

  it("draws a gap instead of a phantom drop when a partial miss is unknown", () => {
    const trend = buildSerpTrend({
      measurementDepth: 50,
      rows: [
        ranking(1, "2026-10-01", hit(3)),
        ranking(2, "2026-10-01", hit(25)),
        ranking(1, "2026-10-02", hit(3)),
        // page 3 failed: the keyword at position 25 is "not found" in the stored items
        ranking(2, "2026-10-02", miss),
      ],
      measurements: [
        measurement(1, "2026-10-01", "ok", 30),
        measurement(2, "2026-10-01", "ok", 30),
        measurement(1, "2026-10-02", "ok", 30),
        measurement(2, "2026-10-02", "partial", 20),
      ],
    });
    expect(trend[0]!.rankingCount).toBe(2);
    expect(trend[1]).toMatchObject({
      rankingCount: null,
      top10: null,
      visibilityScore: null,
      trackedCount: 1,
      incompleteCount: 1,
      unknownCount: 1,
      unitCount: 2,
      measuredDepth: 30,
    });
  });

  it("keeps a partial measurement that found the domain as a valid observation", () => {
    const trend = buildSerpTrend({
      measurementDepth: 50,
      rows: [ranking(1, "2026-10-01", hit(4))],
      measurements: [measurement(1, "2026-10-01", "partial", 20)],
    });
    expect(trend[0]).toMatchObject({
      rankingCount: 1,
      unknownCount: 0,
      incompleteCount: 1,
    });
  });

  it("creates a gap day from a failed row that has no stored SERP", () => {
    const trend = buildSerpTrend({
      measurementDepth: 50,
      rows: [],
      measurements: [measurement(1, "2026-10-03", "failed", 0)],
    });
    expect(trend).toEqual([
      expect.objectContaining({
        date: "2026-10-03",
        rankingCount: null,
        trackedCount: 0,
        unitCount: 1,
        incompleteCount: 1,
        unknownCount: 1,
        measuredDepth: null,
      }),
    ]);
  });

  it("still draws pre-diagnostics history (no measurement row)", () => {
    const trend = buildSerpTrend({
      measurementDepth: 50,
      rows: [ranking(1, "2026-08-01", hit(7)), ranking(2, "2026-08-01", miss)],
      measurements: [],
    });
    expect(trend[0]).toMatchObject({
      rankingCount: 1,
      trackedCount: 2,
      unknownCount: 0,
      incompleteCount: 0,
      measuredDepth: null,
    });
  });

  it("returns days in date order", () => {
    const trend = buildSerpTrend({
      measurementDepth: 50,
      rows: [
        ranking(1, "2026-10-02", hit(1)),
        ranking(1, "2026-10-01", hit(1)),
      ],
      measurements: [],
    });
    expect(trend.map((p) => p.date)).toEqual(["2026-10-01", "2026-10-02"]);
  });
});

describe("lastComparableValue", () => {
  type Point = Parameters<typeof lastComparableValue>[0][0];

  it("skips trailing gap days", () => {
    const point = (rankingCount: number | null) => ({ rankingCount }) as Point;
    expect(
      lastComparableValue([point(40), point(38), point(null)], "rankingCount"),
    ).toBe(38);
    expect(lastComparableValue([point(null)], "rankingCount")).toBeNull();
    expect(lastComparableValue([], "rankingCount")).toBeNull();
  });

  it("reads the latest visibility the chart draws", () => {
    const point = (visibilityScore: number | null) =>
      ({ visibilityScore }) as Point;
    expect(
      lastComparableValue(
        [point(1.2), point(0.3), point(null)],
        "visibilityScore",
      ),
    ).toBe(0.3);
  });
});

describe("latestDayDeltas", () => {
  const window = (date: string, rank: number) =>
    buildSerpTrend({
      measurementDepth: 50,
      rows: [ranking(1, date, hit(rank))],
      measurements: [measurement(1, date, "ok")],
    });

  it("compares the newest day of two windows, figure by figure", () => {
    expect(
      latestDayDeltas(window("2026-10-02", 1), window("2026-09-02", 15)),
    ).toMatchObject({
      latestAvgPositionDelta: -14,
      top1Delta: 1,
      top3Delta: 1,
      top10Delta: 1,
      pagesTop10Delta: 1,
      rankingCountDelta: 0,
    });
  });

  it("states no change without a day to compare with", () => {
    const deltas = latestDayDeltas(window("2026-10-02", 1), []);
    expect(Object.values(deltas)).toEqual(Array(7).fill(null));
  });
});
