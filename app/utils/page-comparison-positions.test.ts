import { describe, expect, it } from "vitest";

import { weeklyPositionSeries } from "./page-comparison-positions";

const pages = [
  { slot: 0, domain: "beispiel-studio.de" },
  { slot: 1, domain: "mitbewerber-a.de" },
  { slot: 2, domain: "mitbewerber-b.de" },
];

const history = {
  weeks: ["2026-09-21", "2026-09-28", "2026-10-05"],
  series: [
    { slot: 0 as const, ranks: [25, null, 19] },
    { slot: 1 as const, ranks: [1, 1, 1] },
    { slot: 2 as const, ranks: [null, 2, 2] },
  ],
};

describe("weeklyPositionSeries", () => {
  const result = weeklyPositionSeries(history, pages, "du");

  it("spans the first to the last week", () => {
    expect(result.startDate).toBe("2026-09-21");
    expect(result.endDate).toBe("2026-10-05");
  });

  it("passes the weekly Monday points through, without daily steps", () => {
    expect(result.series[1]!.points).toEqual([
      { date: "2026-09-21", value: 1 },
      { date: "2026-09-28", value: 1 },
      { date: "2026-10-05", value: 1 },
    ]);
  });

  it("omits null ranks so the line has a gap", () => {
    expect(result.series[0]!.points).toEqual([
      { date: "2026-09-21", value: 25 },
      { date: "2026-10-05", value: 19 },
    ]);
  });

  it("colours by slot and names the own page 'du'", () => {
    expect(result.series.map((s) => s.color)).toEqual([
      "blue",
      "orange",
      "grey",
    ]);
    expect(result.series.map((s) => s.name)).toEqual([
      "du",
      "mitbewerber-a.de",
      "mitbewerber-b.de",
    ]);
  });

  it("sums up the last known ranks for the reader", () => {
    expect(result.summary).toBe(
      "du 19, mitbewerber-a.de 1, mitbewerber-b.de 2",
    );
  });

  it("copes with no history", () => {
    expect(
      weeklyPositionSeries({ weeks: [], series: [] }, pages, "du"),
    ).toEqual({
      startDate: "",
      endDate: "",
      series: [],
      summary: "",
    });
  });
});
