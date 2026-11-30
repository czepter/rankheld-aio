import { describe, expect, it } from "vitest";

import {
  countTicks,
  formatAxisDay,
  formatShortDay,
  lineSegments,
  listDays,
  markIndex,
  nudgeLabels,
  positionTicks,
  rovingIndex,
  scaleY,
  tickIndexes,
} from "./rh-chart";

describe("countTicks", () => {
  it("starts at zero and ends at or above the maximum", () => {
    expect(countTicks(546)).toEqual([0, 200, 400, 600]);
    expect(countTicks(40)).toEqual([0, 20, 40]);
  });

  it("uses whole steps and survives an empty chart", () => {
    expect(countTicks(2)).toEqual([0, 1, 2]);
    expect(countTicks(0)).toEqual([0, 1]);
  });
});

describe("positionTicks", () => {
  it("spans the data instead of starting at zero", () => {
    expect(positionTicks([9.6, 14.9])).toEqual([8, 10, 12, 14, 16]);
  });

  it("never goes above position 1", () => {
    expect(positionTicks([1, 3])).toEqual([1, 2, 3]);
    expect(positionTicks([1.2, 40])[0]).toBe(1);
  });

  it("keeps a height for a flat line and for no data", () => {
    expect(positionTicks([5, 5])).toEqual([5, 6]);
    expect(positionTicks([])).toEqual([1, 10]);
  });
});

describe("scaleY", () => {
  const plot = { top: 20, height: 100 };
  const domain = { min: 0, max: 10 };

  it("puts the maximum on top, and the minimum there when inverted", () => {
    expect(scaleY(10, domain, plot)).toBe(20);
    expect(scaleY(0, domain, plot)).toBe(120);
    expect(scaleY(0, domain, plot, true)).toBe(20);
    expect(scaleY(10, domain, plot, true)).toBe(120);
  });

  it("does not divide by zero on a flat domain", () => {
    expect(Number.isFinite(scaleY(3, { min: 3, max: 3 }, plot))).toBe(true);
  });
});

describe("day axis", () => {
  const days = listDays("2026-10-30", "2026-11-02");

  it("lists both ends and every day between", () => {
    expect(days).toEqual([
      "2026-10-30",
      "2026-10-31",
      "2026-11-01",
      "2026-11-02",
    ]);
    expect(listDays("2026-11-02", "2026-11-01")).toEqual([]);
  });

  it("finds the index of a note day or reports it as not shown", () => {
    expect(markIndex("2026-11-01", days)).toBe(2);
    expect(markIndex("2026-11-09", days)).toBeNull();
  });

  it("spreads ticks including the first and last day", () => {
    expect(tickIndexes(30)).toEqual([0, 7, 15, 22, 29]);
    expect(tickIndexes(3)).toEqual([0, 1, 2]);
    expect(tickIndexes(0)).toEqual([]);
  });

  it("formats days in German", () => {
    expect(formatAxisDay("2026-10-31")).toBe("31. Okt.");
    expect(formatShortDay("2026-11-07")).toBe("07.11.");
  });
});

describe("lineSegments", () => {
  const values = (points: ReadonlyArray<{ value: number | null }>) =>
    lineSegments(points).map((run) => run.map((point) => point.value));

  it("breaks the line at null instead of drawing zero", () => {
    expect(
      values([
        { value: null },
        { value: 3 },
        { value: 4 },
        { value: null },
        { value: null },
        { value: 0 },
      ]),
    ).toEqual([[3, 4], [0]]);
  });

  it("is empty for gaps only", () => {
    expect(values([{ value: null }])).toEqual([]);
  });
});

describe("nudgeLabels", () => {
  const bounds = { min: 10, max: 200 };

  it("leaves labels alone that are far enough apart", () => {
    expect(nudgeLabels([40, 120], 18, bounds)).toEqual([40, 120]);
  });

  it("pushes colliding labels apart and keeps the input order", () => {
    expect(nudgeLabels([105, 100], 18, bounds)).toEqual([118, 100]);
  });

  it("stays inside the bounds at the bottom", () => {
    expect(nudgeLabels([199, 200], 18, bounds)).toEqual([182, 200]);
  });
});

describe("rovingIndex", () => {
  it("moves by one with the arrows and stops at both ends", () => {
    expect(rovingIndex(5, "ArrowLeft", 28)).toBe(4);
    expect(rovingIndex(5, "ArrowRight", 28)).toBe(6);
    expect(rovingIndex(0, "ArrowLeft", 28)).toBe(0);
    expect(rovingIndex(27, "ArrowRight", 28)).toBe(27);
  });

  it("jumps with Home and End", () => {
    expect(rovingIndex(5, "Home", 28)).toBe(0);
    expect(rovingIndex(5, "End", 28)).toBe(27);
  });

  it("leaves every other key, Tab included, to the browser", () => {
    for (const key of ["Tab", "Enter", " ", "ArrowUp", "a"]) {
      expect(rovingIndex(5, key, 28)).toBeNull();
    }
    expect(rovingIndex(0, "End", 0)).toBeNull();
  });
});
