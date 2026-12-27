import { describe, expect, it } from "vitest";
import type { SerpGapReason } from "~~/shared/types/serp-rankings";
import { germanT } from "../test/locale-t";
import {
  closestGapStrip,
  gapHitTargets,
  gapStrips,
  MIN_GAP_TARGET_PX,
} from "./gap-reasons";
import { listDays } from "./rh-chart";

const missed: SerpGapReason = {
  kind: "missed",
  count: 1,
  checkedDepth: null,
  measuredOn: null,
  of: "own",
};

function makeStrips(
  startDate: string,
  endDate: string,
  gapIndexes: readonly number[],
  chartWidth: number,
  left = 40,
  right = 8,
) {
  const days = listDays(startDate, endDate);
  const plotWidth = chartWidth - left - right;
  const x = (index: number) =>
    left + (index * plotWidth) / Math.max(days.length - 1, 1);
  const gapSet = new Set(gapIndexes);

  return gapStrips(
    germanT,
    [
      {
        name: "own.de",
        own: true,
        points: days.map((date, index) => ({
          date,
          value: gapSet.has(index) ? null : 10 + (index % 5),
          x: x(index),
        })),
        gaps: gapIndexes.map((index) => ({
          date: days[index]!,
          reasons: [missed],
        })),
      },
    ],
    { start: left, end: left + plotWidth },
    "de",
  );
}

describe("gapHitTargets (RANKH-166)", () => {
  it.each([
    ["7d", "2026-12-14", "2026-12-20", [0, 2, 3, 6]],
    ["28d", "2026-11-23", "2026-12-20", [0, 5, 10, 11, 12, 20, 27]],
    ["30d (1m)", "2026-11-21", "2026-12-20", [1, 2, 14, 28, 29]],
    ["90d (3m)", "2026-09-22", "2026-12-20", [0, 1, 2, 30, 60, 61, 88, 89]],
  ] as const)(
    "guarantees >= 24 px non-overlapping targets and full day coverage on 390 px (%s)",
    (_label, startDate, endDate, gapIndexes) => {
      const chartWidth = 346;
      const strips = makeStrips(startDate, endDate, gapIndexes, chartWidth);
      const targets = gapHitTargets(strips, { min: 0, max: chartWidth });

      expect(targets.length).toBeGreaterThan(0);

      for (let index = 0; index < targets.length; index += 1) {
        const target = targets[index]!;
        expect(target.width).toBeGreaterThanOrEqual(MIN_GAP_TARGET_PX);
        expect(target.left).toBeGreaterThanOrEqual(0);
        expect(target.right).toBeLessThanOrEqual(chartWidth + 0.001);
        if (index > 0) {
          expect(target.left).toBeGreaterThanOrEqual(
            targets[index - 1]!.right - 0.01,
          );
        }
      }

      /* Every gap day belongs to exactly one hit target in chronological order. */
      expect(
        targets.flatMap((target) => target.strips.map((strip) => strip.date)),
      ).toEqual(strips.map((strip) => strip.date));
    },
  );

  it("keeps wide spaced days as separate individual targets on desktop", () => {
    const chartWidth = 900;
    const strips = makeStrips(
      "2026-12-14",
      "2026-12-20",
      [0, 2, 3, 6],
      chartWidth,
    );
    const targets = gapHitTargets(strips, { min: 0, max: chartWidth });

    expect(targets).toHaveLength(4);
    expect(targets.every((target) => target.strips.length === 1)).toBe(true);
    expect(targets.every((target) => target.width >= MIN_GAP_TARGET_PX)).toBe(
      true,
    );
  });

  it("expands isolated narrow empty days to 24 px on 390 px 90d charts", () => {
    const chartWidth = 346;
    const strips = makeStrips("2026-09-22", "2026-12-20", [45], chartWidth);
    expect(strips[0]!.to - strips[0]!.from).toBeLessThan(5);

    const targets = gapHitTargets(strips, { min: 0, max: chartWidth });
    expect(targets).toHaveLength(1);
    expect(targets[0]!.width).toBe(MIN_GAP_TARGET_PX);
    expect(
      Math.abs((targets[0]!.left + targets[0]!.right) / 2 - strips[0]!.x),
    ).toBeLessThan(0.01);
  });

  it("merges adjacent narrow empty days and resolves pointer x via closestGapStrip", () => {
    const chartWidth = 346;
    const strips = makeStrips(
      "2026-09-22",
      "2026-12-20",
      [40, 41, 42],
      chartWidth,
    );
    const targets = gapHitTargets(strips, { min: 0, max: chartWidth });

    expect(targets).toHaveLength(1);
    expect(targets[0]!.strips).toHaveLength(3);
    expect(targets[0]!.width).toBeGreaterThanOrEqual(MIN_GAP_TARGET_PX);

    expect(closestGapStrip(targets[0]!, strips[0]!.x).date).toBe(
      strips[0]!.date,
    );
    expect(closestGapStrip(targets[0]!, strips[1]!.x).date).toBe(
      strips[1]!.date,
    );
    expect(closestGapStrip(targets[0]!, strips[2]!.x).date).toBe(
      strips[2]!.date,
    );
  });
});
