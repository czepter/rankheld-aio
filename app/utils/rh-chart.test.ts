import { describe, expect, it } from "vitest";

import {
  axisTicks,
  barPath,
  countTicks,
  fittingTicks,
  formatAxisDay,
  formatDayRange,
  formatShortDay,
  lineSegments,
  listDays,
  markIndex,
  nudgeLabels,
  percentTicks,
  placeBarLabel,
  positionTicks,
  RH_SERIES_COLOR,
  ratioTicks,
  rovingIndex,
  scaleY,
  sparklineGeometry,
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

  it("writes a period, with years only across a year boundary", () => {
    expect(formatDayRange("2026-11-11", "2026-12-08")).toBe("11.11.–08.12.");
    expect(formatDayRange("2026-12-29", "2027-01-25")).toBe(
      "29.12.2026–25.01.2027",
    );
    expect(formatDayRange("2026-12-08", "2026-12-08")).toBe("08.12.");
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

describe("sparklineGeometry", () => {
  const box = { width: 100, height: 36 };

  it("spreads the days over the width, high values on top", () => {
    expect(sparklineGeometry([0, 5, 10], box)).toEqual({
      lines: ["0,34 50,18 100,2"],
      areas: ["0,36 0,34 50,18 100,2 100,36"],
      dots: [],
    });
  });

  it("puts the smallest value on top when inverted", () => {
    expect(sparklineGeometry([1, 11], box, true)!.lines).toEqual([
      "0,2 100,34",
    ]);
  });

  it("splits line and area at a gap instead of bridging it", () => {
    const geometry = sparklineGeometry([1, 2, null, 3, 4], box)!;
    expect(geometry.lines).toHaveLength(2);
    expect(geometry.areas).toHaveLength(2);
    expect(geometry.lines[0]!.startsWith("0,")).toBe(true);
    expect(geometry.lines[1]!.startsWith("75,")).toBe(true);
  });

  it("draws a lone day as a dot", () => {
    expect(sparklineGeometry([null, 4, null], box)).toEqual({
      lines: [],
      areas: [],
      dots: [{ x: 50, y: 18 }],
    });
    expect(sparklineGeometry([7], box)!.dots).toEqual([{ x: 50, y: 18 }]);
  });

  it("runs a flat series through the middle", () => {
    expect(sparklineGeometry([3, 3, 3], box)!.lines).toEqual([
      "0,18 50,18 100,18",
    ]);
  });

  it("draws nothing without a value", () => {
    expect(sparklineGeometry([], box)).toBeNull();
    expect(sparklineGeometry([null, null], box)).toBeNull();
  });
});

describe("percentTicks", () => {
  it("spans the data instead of starting at zero", () => {
    expect(percentTicks([18.1, 25.9])).toEqual([18, 20, 22, 24, 26]);
  });

  it("never leaves 0 to 100", () => {
    expect(percentTicks([97.2, 100])).toEqual([97, 98, 99, 100]);
    expect(percentTicks([0, 0.4])).toEqual([0, 1]);
    expect(percentTicks([0, 100])).toEqual([0, 25, 50, 75, 100]);
  });

  it("keeps a height when every value is the same, also at both ends", () => {
    expect(percentTicks([0, 0, 0])).toEqual([0, 1, 2]);
    expect(percentTicks([100, 100])).toEqual([99, 100]);
    expect(percentTicks([71.4])).toEqual([70, 71, 72, 73]);
  });

  it("has an axis without values", () => {
    expect(percentTicks([])).toEqual([0, 50, 100]);
  });
});

describe("series colours", () => {
  it("are token variables only", () => {
    expect(RH_SERIES_COLOR).toEqual({
      blue: "var(--blue)",
      blue2: "var(--blue-2)",
      blue3: "var(--blue-3)",
      orange: "var(--orange)",
      green: "var(--green)",
      grey: "var(--grey-series)",
      red: "var(--red)",
    });
  });
});

describe("fittingTicks", () => {
  const closest = (indexes: number[]) =>
    Math.min(...indexes.slice(1).map((index, k) => index - indexes[k]!));

  it("labels every bar while each has room", () => {
    expect(fittingTicks(5, 43, 41)).toEqual([0, 1, 2, 3, 4]);
  });

  it("keeps the closest two labels apart, not just the average", () => {
    /* Thirteen weeks, 17 px apart: six labels would put two 34 px apart. */
    const ticks = fittingTicks(13, 17, 41);
    expect(closest(ticks) * 17).toBeGreaterThanOrEqual(41);
    expect(ticks).toEqual([0, 3, 6, 9, 12]);
  });

  it("always keeps the first and the last", () => {
    expect(fittingTicks(90, 2, 48)).toEqual([0, 30, 59, 89]);
    expect(fittingTicks(40, 1, 200)).toEqual([0, 39]);
    expect(fittingTicks(1, 100, 40)).toEqual([0]);
    expect(fittingTicks(0, 100, 40)).toEqual([]);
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

describe("barPath", () => {
  it("rounds only the tip of a bar above its base", () => {
    expect(barPath({ x: 10, width: 8, base: 100, tip: 60 })).toBe(
      "M10,100V62Q10,60 12,60H16Q18,60 18,62V100Z",
    );
  });

  it("rounds only the tip of a bar below its base", () => {
    expect(barPath({ x: 10, width: 8, base: 100, tip: 140 })).toBe(
      "M10,100V138Q10,140 12,140H16Q18,140 18,138V100Z",
    );
  });

  it("has no radius for an empty bar", () => {
    expect(barPath({ x: 10, width: 8, base: 100, tip: 100 })).toBe(
      "M10,100V100Q10,100 10,100H18Q18,100 18,100V100Z",
    );
  });
});
