import { describe, expect, it } from "vitest";

import type { SerpTrendPoint } from "~~/shared/types/serp-rankings";
import { serpWeekOverWeek } from "./overview-serp";

const day = (date: string, top10: number | null) =>
  ({ date, top10 }) as SerpTrendPoint;

describe("serpWeekOverWeek", () => {
  it("compares the newest day with the one seven days before", () => {
    expect(
      serpWeekOverWeek(
        [
          day("2026-11-21", 100),
          day("2026-11-22", 117),
          day("2026-11-28", 121),
          day("2026-11-29", 128),
        ],
        "top10",
      ),
    ).toEqual({
      value: 128,
      delta: 11,
      asOf: "2026-11-29",
      baselineDate: "2026-11-22",
    });
  });

  it("takes the newest comparable day at or before a week earlier", () => {
    expect(
      serpWeekOverWeek(
        [
          day("2026-11-12", 90),
          day("2026-11-19", 100),
          day("2026-11-22", null),
          day("2026-11-29", 96),
        ],
        "top10",
      ),
    ).toEqual({
      value: 96,
      delta: -4,
      asOf: "2026-11-29",
      baselineDate: "2026-11-19",
    });
  });

  it("skips gap days at the newest end too", () => {
    expect(
      serpWeekOverWeek(
        [day("2026-11-20", 5), day("2026-11-28", 5), day("2026-11-29", null)],
        "top10",
      ),
    ).toEqual({
      value: 5,
      delta: 0,
      asOf: "2026-11-28",
      baselineDate: "2026-11-20",
    });
  });

  it("shows only the value without a week of history", () => {
    expect(
      serpWeekOverWeek([day("2026-11-25", 3), day("2026-11-29", 7)], "top10"),
    ).toEqual({
      value: 7,
      delta: null,
      asOf: "2026-11-29",
      baselineDate: null,
    });
  });

  it("is empty without a comparable day", () => {
    const empty = { value: null, delta: null, asOf: null, baselineDate: null };
    expect(serpWeekOverWeek([], "top10")).toEqual(empty);
    expect(serpWeekOverWeek([day("2026-11-29", null)], "top10")).toEqual(empty);
  });
});
