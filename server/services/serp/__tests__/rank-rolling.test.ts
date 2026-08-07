import { describe, expect, it } from "vitest";
import {
  ROLLING_RANK_WINDOW_DAYS,
  rollingRankWindows,
} from "#server/services/serp/ranking-shapes";

describe("rollingRankWindows", () => {
  it("defaults to a seven-day window", () => {
    expect(ROLLING_RANK_WINDOW_DAYS).toBe(7);
  });

  it("reports null until the window is full", () => {
    const windows = rollingRankWindows([5, 6, 7], 3);

    expect(windows[0]).toEqual({
      avg: null,
      best: null,
      worst: null,
      range: null,
    });
    expect(windows[1]).toEqual({
      avg: null,
      best: null,
      worst: null,
      range: null,
    });
    expect(windows[2]).toEqual({ avg: 6, best: 5, worst: 7, range: 2 });
  });

  it("slides the window forward one day at a time", () => {
    const windows = rollingRankWindows([10, 20, 30, 40], 2);

    expect(windows[1]).toEqual({ avg: 15, best: 10, worst: 20, range: 10 });
    expect(windows[2]).toEqual({ avg: 25, best: 20, worst: 30, range: 10 });
    expect(windows[3]).toEqual({ avg: 35, best: 30, worst: 40, range: 10 });
  });

  it("refuses to average a window with an unranked day in it", () => {
    // A null here means the domain was measured and did not rank. Averaging
    // over "the days we did rank" produces a number whose meaning changes
    // with how many days that was, so the whole window reports null.
    const windows = rollingRankWindows([5, null, 7, 8], 3);

    expect(windows[2]).toEqual({
      avg: null,
      best: null,
      worst: null,
      range: null,
    });
    expect(windows[3]).toEqual({
      avg: null,
      best: null,
      worst: null,
      range: null,
    });
  });

  it("reports a zero range for a rank that did not move", () => {
    expect(rollingRankWindows([4, 4, 4], 3)[2]).toEqual({
      avg: 4,
      best: 4,
      worst: 4,
      range: 0,
    });
  });

  it("rounds the average to one decimal", () => {
    expect(rollingRankWindows([1, 2, 2], 3)[2]?.avg).toBe(1.7);
  });

  it("returns one entry per input day, including for an empty input", () => {
    expect(rollingRankWindows([], 3)).toEqual([]);
    expect(rollingRankWindows([1, 2], 3)).toHaveLength(2);
  });
});
