import { describe, expect, it } from "vitest";

import {
  axisTicks,
  countTicks,
  formatAxisDay,
  formatShortDay,
  lineSegments,
  listDays,
  markIndex,
  nudgeLabels,
  placeBarLabel,
  positionTicks,
  ratioTicks,
  rovingIndex,
  scaleY,
  tickIndexes,
  xTickCount,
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

describe("placeBarLabel", () => {
  /* A 509 px chart: the plot starts after the y labels at 46 px, ends 8 px
     before the frame and has its zero line at 208 px. */
  const plot = { left: 46, right: 501, bottom: 208 };
  const label = { width: 128, height: 28 };
  const place = (centre: number, top: number, box = label, area = plot) =>
    placeBarLabel({ centre, top }, box, area);

  it("centres the label 6 px above the bar", () => {
    expect(place(250, 120)).toEqual({ left: 186, top: 86 });
  });

  it("stays right of the y labels on the first bar", () => {
    expect(place(54, 90)).toEqual({ left: 46, top: 56 });
  });

  it("stays inside the plot on the last bar", () => {
    expect(place(493, 62)).toEqual({ left: 373, top: 28 });
  });

  it("moves only as far as needed", () => {
    // Half a label is 64 px, so 110 px is the first centre that fits.
    expect(place(110, 90).left).toBe(46);
    expect(place(111, 90).left).toBe(47);
  });

  it("uses the width of the label it is given", () => {
    expect(place(493, 62, { width: 90, height: 28 }).left).toBe(411);
    expect(place(493, 62, { width: 180, height: 28 }).left).toBe(321);
  });

  it("stays below the top of the frame on a tall bar", () => {
    expect(place(250, 22).top).toBe(0);
  });

  it("ends above the zero line on a low bar and on an empty day", () => {
    for (const barTop of [206.5, 208]) {
      const { top } = place(250, barTop);
      expect(top + label.height).toBe(Math.min(barTop, 208) - 6);
      expect(top + label.height).toBeLessThan(plot.bottom);
    }
  });

  it("ends above the zero line even for a point below it", () => {
    expect(place(250, 240).top + label.height).toBe(202);
  });

  it("keeps the y labels free when the plot is narrower than the label", () => {
    const narrow = { left: 46, right: 140, bottom: 208 };

    expect(place(60, 90, label, narrow).left).toBe(46);
    expect(place(130, 90, label, narrow).left).toBe(46);
  });
});

describe("axis kinds of the line chart", () => {
  it("keeps a click rate below 1 % on its own scale", () => {
    expect(ratioTicks(0.7)).toEqual([0, 0.2, 0.4, 0.6, 0.8]);
    expect(axisTicks([0.4, 0.7], "ratio").at(-1)).toBeCloseTo(0.8);
  });

  it("starts percentages and counts at zero", () => {
    expect(ratioTicks(23.8)).toEqual([0, 10, 20, 30]);
    expect(axisTicks([0, 0, 3], "count")).toEqual([0, 1, 2, 3]);
    expect(axisTicks([0], "count")[0]).toBe(0);
  });

  it("has a usable axis when every value is zero", () => {
    expect(ratioTicks(0)).toEqual([0, 1]);
  });

  it("leaves the position axis as it was", () => {
    expect(axisTicks([4, 9], "position")).toEqual(positionTicks([4, 9]));
    expect(axisTicks([1, 2], "position")[0]).toBe(1);
  });
});

describe("xTickCount", () => {
  it("allows one date per 60px of plot, five at most", () => {
    expect(xTickCount(172)).toBe(3);
    expect(xTickCount(239)).toBe(4);
    expect(xTickCount(240)).toBe(5);
    expect(xTickCount(900)).toBe(5);
  });

  it("always labels both ends", () => {
    expect(xTickCount(1)).toBe(2);
  });
});
