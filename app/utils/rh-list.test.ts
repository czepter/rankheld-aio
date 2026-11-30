import { describe, expect, it } from "vitest";
import {
  barPercent,
  clampPage,
  emptyRowsText,
  knownChange,
  largest,
  NO_MATCH_TEXT,
  pageCount,
  pageRange,
  positionSortValue,
  readyCount,
  sumOf,
} from "./rh-list";

describe("paging", () => {
  it("counts at least one page", () => {
    expect(pageCount(0, 25)).toBe(1);
    expect(pageCount(25, 25)).toBe(1);
    expect(pageCount(26, 25)).toBe(2);
  });

  it("is one page without a page size", () => {
    expect(pageCount(900, 0)).toBe(1);
  });

  it("clamps the page when the rows shrink", () => {
    expect(clampPage(5, 30, 25)).toBe(2);
    expect(clampPage(0, 30, 25)).toBe(1);
    expect(clampPage(3, 0, 25)).toBe(1);
  });

  it("names first and last row of a page", () => {
    expect(pageRange(1, 312, 25)).toEqual({ from: 1, to: 25 });
    expect(pageRange(13, 312, 25)).toEqual({ from: 301, to: 312 });
    expect(pageRange(99, 30, 25)).toEqual({ from: 26, to: 30 });
    expect(pageRange(1, 0, 25)).toEqual({ from: 0, to: 0 });
  });
});

describe("bar and sums", () => {
  it("scales against the largest value", () => {
    expect(barPercent(50, 200)).toBe(25);
    expect(barPercent(200, 200)).toBe(100);
    expect(barPercent(0, 200)).toBe(0);
    expect(barPercent(5, 0)).toBe(0);
  });

  it("finds the largest value and the sum", () => {
    expect(largest([])).toBe(0);
    expect(largest([3, 9, 1])).toBe(9);
    expect(sumOf([1200, 34])).toBe(1234);
  });
});

describe("invented changes", () => {
  it("treats 0 and a missing change alike", () => {
    expect(knownChange(0)).toBeNull();
    expect(knownChange(null)).toBeNull();
    expect(knownChange(undefined)).toBeNull();
    expect(knownChange(-1.2)).toBe(-1.2);
    expect(knownChange(3)).toBe(3);
  });
});

describe("empty tables", () => {
  const noData = "Keine Daten.";

  it("says no data only for an empty feed", () => {
    expect(emptyRowsText({ loaded: 0, noData })).toBe(noData);
    expect(emptyRowsText({ loaded: 4, noData })).toBe(NO_MATCH_TEXT);
  });

  it("blames the filter when the server applied one", () => {
    expect(emptyRowsText({ loaded: 0, noData, serverFiltered: true })).toBe(
      NO_MATCH_TEXT,
    );
  });

  it("shows no count while not ready", () => {
    expect(readyCount("loading", 0)).toBe("—");
    expect(readyCount("failed", 0)).toBe("—");
    expect(readyCount("ready", 1234)).toBe("1.234");
  });

  it("sorts an unknown position behind every known one", () => {
    expect(positionSortValue(null)).toBeGreaterThan(positionSortValue(100));
    expect(positionSortValue(1.5)).toBe(1.5);
  });
});
