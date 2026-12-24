import { describe, expect, it } from "vitest";

import { carryForwardRankings } from "../carry-forward";
import type { SerpFrequencyChange } from "~~/shared/utils/serp-fetch-frequency";

const row = (serpKeywordId: number, date: string) => ({ serpKeywordId, date });
const measured = (serpKeywordId: number, date: string, status: string) => ({
  serpKeywordId,
  date,
  status,
});

/** Unit 1 is measured daily and so names the days; unit 2 is the carried one. */
const carried = (
  fetchFrequency: string,
  own: { serpKeywordId: number; date: string }[],
  days: string[],
  measurements: ReturnType<typeof measured>[] = [],
  frequencyChanges: SerpFrequencyChange[] = [],
) =>
  carryForwardRankings({
    rows: [...days.map((date) => row(1, date)), ...own],
    measurements,
    units: [
      { id: 1, fetchFrequency: "high" },
      { id: 2, fetchFrequency },
    ],
    frequencyChanges,
    startDate: "2026-10-01",
    endDate: "2026-11-30",
  })
    .rows.filter((entry) => entry.serpKeywordId === 2)
    .map((entry) => entry.date);

describe("carryForwardRankings", () => {
  it("lets a weekly result stand for eight days, from before the window too", () => {
    expect(
      carried(
        "medium",
        [row(2, "2026-09-28")],
        ["2026-10-01", "2026-10-06", "2026-10-07"],
      ),
    ).toEqual(["2026-10-01", "2026-10-06"]);
  });

  it("carries nothing for a daily keyword and invents no day", () => {
    expect(
      carried("high", [row(2, "2026-10-01")], ["2026-10-01", "2026-10-02"]),
    ).toEqual(["2026-10-01"]);
    expect(carried("low", [row(2, "2026-10-01")], ["2026-10-04"])).toEqual([
      "2026-10-01",
      "2026-10-04",
    ]);
  });

  it("lets the newest result decide a day, whatever it says", () => {
    const filled = carryForwardRankings({
      rows: [row(1, "2026-10-02"), row(1, "2026-10-03"), row(2, "2026-10-01")],
      measurements: [measured(2, "2026-10-02", "failed")],
      units: [{ id: 2, fetchFrequency: "low" }],
      frequencyChanges: [],
      startDate: "2026-10-01",
      endDate: "2026-11-30",
    });
    /* No result after the failure, and none of the older one either. */
    expect(filled.rows.filter((entry) => entry.serpKeywordId === 2)).toEqual([
      row(2, "2026-10-01"),
    ]);
    expect(filled.measurements.map((m) => [m.date, m.status])).toEqual([
      ["2026-10-02", "failed"],
      ["2026-10-03", "failed"],
    ]);
  });

  it("leaves a day with a measurement of its own as it is", () => {
    expect(
      carried(
        "low",
        [row(2, "2026-10-01")],
        ["2026-10-02", "2026-10-03"],
        [measured(2, "2026-10-02", "failed")],
      ),
    ).toEqual(["2026-10-01"]);
    expect(
      carried(
        "low",
        [row(2, "2026-10-01")],
        ["2026-10-02"],
        [measured(2, "2026-10-01", "partial")],
      ),
    ).toEqual(["2026-10-01", "2026-10-02"]);
  });

  const switched = (
    previousFrequency: string,
    changedAt: string,
  ): SerpFrequencyChange => ({
    serpKeywordId: 2,
    previousFrequency,
    changedAt: new Date(changedAt),
  });
  const span = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, i) => `2026-10-${from + i}`);

  it("keeps a weekly result standing on the days before a switch to daily", () => {
    expect(
      carried(
        "high",
        [row(2, "2026-10-11"), row(2, "2026-10-18")],
        span(11, 23),
        [],
        [switched("medium", "2026-10-22T18:45:00Z")],
      ),
    ).toEqual(span(11, 22));
  });

  it("does not carry on the days before a switch from daily to weekly", () => {
    expect(
      carried(
        "medium",
        [row(2, "2026-10-11"), row(2, "2026-10-20")],
        span(11, 25),
        [],
        [switched("high", "2026-10-20T09:00:00Z")],
      ),
    ).toEqual(["2026-10-11", ...span(20, 25)]);
  });

  it("judges each day by the cadence between two switches", () => {
    expect(
      carried(
        "medium",
        [row(2, "2026-10-11"), row(2, "2026-10-18")],
        span(11, 23),
        [],
        [
          switched("medium", "2026-10-13T10:00:00Z"),
          switched("high", "2026-10-20T10:00:00Z"),
        ],
      ),
    ).toEqual([
      "2026-10-11",
      "2026-10-12",
      "2026-10-13",
      ...span(18, 18),
      ...span(21, 23),
    ]);
  });
});
