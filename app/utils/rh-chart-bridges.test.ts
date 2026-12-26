import { describe, expect, it } from "vitest";
import { lineBridges, pointBands } from "./rh-chart";

// RANKH-160: a dashed link only from one measured day to the next measured
// one, across days without figures; nothing before the first or after the
// last measured day, and no made-up value in between.

const day = (date: string, value: number | null) => ({ date, value });

describe("lineBridges", () => {
  it("links the measured days around a gap and nothing else", () => {
    const bridges = lineBridges([
      day("2026-12-13", null),
      day("2026-12-14", null),
      day("2026-12-15", 10),
      day("2026-12-16", null),
      day("2026-12-17", null),
      day("2026-12-18", 12),
      day("2026-12-19", 13),
      day("2026-12-20", null),
      day("2026-12-21", null),
    ]);

    expect(
      bridges.map(({ from, to }) => [from.date, from.value, to.date, to.value]),
    ).toEqual([["2026-12-15", 10, "2026-12-18", 12]]);
  });

  it("links every gap between two measured days", () => {
    const bridges = lineBridges([
      day("2026-12-15", 1),
      day("2026-12-16", null),
      day("2026-12-17", 2),
      day("2026-12-18", null),
      day("2026-12-19", 3),
    ]);

    expect(bridges.map(({ from, to }) => [from.value, to.value])).toEqual([
      [1, 2],
      [2, 3],
    ]);
  });

  it("does not link across a null that is no gap", () => {
    const gaps = new Set(["2026-12-16"]);
    const bridges = lineBridges(
      [
        day("2026-12-15", 1),
        day("2026-12-16", null),
        day("2026-12-17", 2),
        day("2026-12-18", null),
        day("2026-12-19", 3),
      ],
      (point) => gaps.has(point.date),
    );

    expect(bridges.map(({ from, to }) => [from.value, to.value])).toEqual([
      [1, 2],
    ]);
  });

  it("links nothing on a line without gaps or without two measured days", () => {
    expect(lineBridges([day("2026-12-15", 1), day("2026-12-16", 2)])).toEqual(
      [],
    );
    expect(
      lineBridges([day("2026-12-15", null), day("2026-12-16", 2)]),
    ).toEqual([]);
  });
});

describe("pointBands", () => {
  it("gives each point the room halfway to its neighbours", () => {
    expect(pointBands([10, 20, 40], 0, 50)).toEqual([
      { from: 0, to: 15 },
      { from: 15, to: 30 },
      { from: 30, to: 50 },
    ]);
  });
});
