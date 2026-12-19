import { describe, expect, it } from "vitest";

import {
  MILESTONE_LADDERS,
  bestPoint,
  buildTrack,
  fillDays,
  lastDays,
  lastReached,
  levelWindow,
  levelsReached,
  nextLevel,
  nextLevelIndex,
  progressPercent,
  remainingToNext,
  runningCount,
  slidingSum,
} from "../milestones";

const series = (start: string, values: number[]) =>
  fillDays(
    values.map((value, index) => ({
      date: new Date(Date.parse(`${start}T00:00:00Z`) + index * 86_400_000)
        .toISOString()
        .slice(0, 10),
      value,
    })),
    start,
    new Date(
      Date.parse(`${start}T00:00:00Z`) + (values.length - 1) * 86_400_000,
    )
      .toISOString()
      .slice(0, 10),
    () => 0,
  );

describe("fillDays", () => {
  it("fills a missing day with zero or with the previous value", () => {
    const rows = [
      { date: "2026-12-01", value: 4 },
      { date: "2026-12-04", value: 7 },
    ];
    expect(fillDays(rows, "2026-12-01", "2026-12-04", () => 0)).toEqual([
      { date: "2026-12-01", value: 4 },
      { date: "2026-12-02", value: 0 },
      { date: "2026-12-03", value: 0 },
      { date: "2026-12-04", value: 7 },
    ]);
    expect(
      fillDays(
        rows,
        "2026-12-01",
        "2026-12-04",
        (previous) => previous ?? 0,
      ).map((point) => point.value),
    ).toEqual([4, 4, 4, 7]);
  });

  it("crosses a month end", () => {
    expect(
      fillDays([], "2026-11-30", "2026-12-01", () => 1).map((p) => p.date),
    ).toEqual(["2026-11-30", "2026-12-01"]);
  });
});

describe("slidingSum", () => {
  it("sums what exists while the series is young, then drops old days", () => {
    const daily = series("2026-12-01", [1, 1, 1, 1, 10]);
    expect(slidingSum(daily, 3).map((point) => point.value)).toEqual([
      1, 2, 3, 3, 12,
    ]);
  });

  it("defaults to 28 days", () => {
    const daily = series(
      "2026-01-01",
      Array.from({ length: 30 }, () => 1),
    );
    expect(slidingSum(daily).at(-1)!.value).toBe(28);
    expect(slidingSum(daily)[26]!.value).toBe(27);
  });
});

describe("runningCount", () => {
  it("counts days up to each day and keeps the total", () => {
    const counted = runningCount(
      ["2026-12-02", "2026-12-02", "2026-12-04"],
      "2026-12-01",
      "2026-12-05",
    );
    expect(counted.map((point) => point.value)).toEqual([0, 2, 2, 3, 3]);
  });

  it("is a single zero on a day without anything done", () => {
    expect(runningCount([], "2026-12-05", "2026-12-05")).toEqual([
      { date: "2026-12-05", value: 0 },
    ]);
  });
});

describe("levelsReached", () => {
  it("dates a level on the first day the value is at or above it", () => {
    const levels = levelsReached(
      [5, 10, 25],
      series("2026-12-01", [3, 5, 9, 10, 11]),
    );
    expect(levels).toEqual([
      { value: 5, reachedOn: "2026-12-02" },
      { value: 10, reachedOn: "2026-12-04" },
      { value: 25, reachedOn: null },
    ]);
  });

  it("keeps a level reached after the value drops", () => {
    const levels = levelsReached([5], series("2026-12-01", [6, 1, 0]));
    expect(levels[0]!.reachedOn).toBe("2026-12-01");
  });
});

describe("bestPoint", () => {
  it("is the highest value on its first day", () => {
    expect(bestPoint(series("2026-12-01", [1, 9, 4, 9]))).toEqual({
      date: "2026-12-02",
      value: 9,
    });
  });

  it("is null for an empty series", () => {
    expect(bestPoint([])).toBeNull();
  });
});

describe("buildTrack", () => {
  it("takes the newest value as current", () => {
    const track = buildTrack("top1", series("2026-12-01", [0, 1, 3, 2]));
    expect(track.state).toBe("ready");
    expect(track.current).toBe(2);
    expect(track.best).toEqual({ date: "2026-12-03", value: 3 });
    expect(track.levels.map((level) => level.reachedOn)).toEqual([
      "2026-12-02",
      "2026-12-03",
      null,
      null,
      null,
      null,
      null,
    ]);
  });

  it("has no data source for a null series", () => {
    const track = buildTrack("clicks", null);
    expect(track).toMatchObject({
      state: "missing",
      current: null,
      best: null,
      series: [],
    });
    expect(track.levels).toHaveLength(MILESTONE_LADDERS.clicks.length);
    expect(track.levels.every((level) => level.reachedOn === null)).toBe(true);
  });

  it("carries the issue of a pending track, and none for another state", () => {
    expect(buildTrack("clicks", "pending", "failed").issue).toBe("failed");
    expect(buildTrack("clicks", null, "failed").issue).toBeNull();
    expect(
      buildTrack("clicks", [{ date: "2026-07-01", value: 3 }]).issue,
    ).toBeNull();
  });

  it("is pending for a source that has delivered nothing yet", () => {
    for (const series of ["pending" as const, []]) {
      const track = buildTrack("top10", series);
      expect(track).toMatchObject({
        state: "pending",
        current: null,
        best: null,
        series: [],
      });
      expect(track.levels.every((level) => level.reachedOn === null)).toBe(
        true,
      );
    }
  });
});

describe("next level, progress and remainder", () => {
  const levels = [
    { value: 100, reachedOn: "2026-03-14" },
    { value: 250, reachedOn: "2026-09-02" },
    { value: 500, reachedOn: null },
    { value: 1000, reachedOn: null },
  ];

  it("names the lowest level not reached", () => {
    expect(nextLevelIndex(levels)).toBe(2);
    expect(nextLevel(levels)).toEqual({ value: 500, reachedOn: null });
    expect(lastReached(levels)).toEqual({
      value: 250,
      reachedOn: "2026-09-02",
    });
  });

  it("gives progress and what is missing", () => {
    expect(progressPercent(412, levels)).toBe(82);
    expect(remainingToNext(412, levels)).toBe(88);
  });

  it("never goes below zero or above a full meter", () => {
    expect(remainingToNext(900, levels)).toBe(0);
    expect(progressPercent(900, levels)).toBe(100);
    expect(progressPercent(0, levels)).toBe(0);
  });

  it("is full with nothing missing once all levels are reached", () => {
    const done = levels.map((level) => ({ ...level, reachedOn: "2026-12-01" }));
    expect(nextLevel(done)).toBeNull();
    expect(lastReached(done)?.value).toBe(1000);
    expect(progressPercent(5000, done)).toBe(100);
    expect(remainingToNext(5000, done)).toBe(0);
  });

  it("has no last level before the first is reached", () => {
    expect(
      lastReached(levels.map((level) => ({ ...level, reachedOn: null }))),
    ).toBeNull();
  });
});

describe("levelWindow", () => {
  const clicks = MILESTONE_LADDERS.clicks;

  it("starts at the first level for a young project", () => {
    expect(levelWindow(clicks, 0).levels).toEqual(clicks.slice(0, 7));
    expect(levelWindow(clicks, 2).start).toBe(0);
  });

  it("ends four levels after the next one, scrolling earlier ones out", () => {
    const window = levelWindow(clicks, 5);
    expect(window.levels).toEqual(clicks.slice(3, 10));
    expect(window.start).toBe(3);
  });

  it("shows what comes next for a project at 30.000 clicks", () => {
    const next = clicks.findIndex((value) => value > 30_000);
    expect(levelWindow(clicks, next).levels).toEqual(clicks.slice(3, 10));
  });

  it("shows the last seven once everything is reached", () => {
    const window = levelWindow(clicks, clicks.length);
    expect(window.levels).toEqual(clicks.slice(3));
  });

  it("returns a short ladder whole", () => {
    expect(levelWindow([1, 2, 3], 1).levels).toEqual([1, 2, 3]);
  });
});

describe("lastDays", () => {
  it("cuts to the last days", () => {
    expect(lastDays(series("2026-12-01", [1, 2, 3, 4]), 2)).toEqual([
      { date: "2026-12-03", value: 3 },
      { date: "2026-12-04", value: 4 },
    ]);
  });
});
