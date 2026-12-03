import { describe, expect, it } from "vitest";

import { carryForwardRankings } from "../carry-forward";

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
) =>
  carryForwardRankings({
    rows: [...days.map((date) => row(1, date)), ...own],
    measurements,
    units: [
      { id: 1, fetchFrequency: "high" },
      { id: 2, fetchFrequency },
    ],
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

  it("keeps a day with a failed measurement open and carries no partial result", () => {
    const days = ["2026-10-02", "2026-10-03"];
    expect(
      carried("low", [row(2, "2026-10-01")], days, [
        measured(2, "2026-10-02", "failed"),
      ]),
    ).toEqual(["2026-10-01", "2026-10-03"]);
    expect(
      carried("low", [row(2, "2026-10-01")], days, [
        measured(2, "2026-10-01", "partial"),
      ]),
    ).toEqual(["2026-10-01"]);
  });
});
