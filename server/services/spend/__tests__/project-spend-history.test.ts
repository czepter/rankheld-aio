import { describe, expect, it, vi } from "vitest";

// Shaping only; the loaders that read the database are not under test here.
vi.mock("#server/repositories/provider-cost.repo", () => ({}));
vi.mock("#server/services/projects/ownership", () => ({}));

const {
  buildProjectSpendHistory,
  forecastMonth,
  isProjectSpendPeriod,
  spendRanges,
} = await import("../project-spend-history");

const row = (day: string, feature: string, calls: number) => ({
  day,
  feature,
  calls,
});

describe("spendRanges", () => {
  it("takes the month so far and the month before, to the same day", () => {
    expect(spendRanges("month", new Date("2026-12-10T12:00:00Z"))).toEqual({
      since: "2026-12-01",
      until: "2026-12-10",
      previousSince: "2026-11-01",
      previousUntil: "2026-11-30",
      previousSameSpanUntil: "2026-11-10",
    });
    expect(
      spendRanges("month", new Date("2027-01-03T00:00:00Z")),
    ).toMatchObject({
      previousSince: "2026-12-01",
      previousUntil: "2026-12-31",
    });
  });

  it("stops the same span at the end of a shorter month before", () => {
    expect(
      spendRanges("month", new Date("2026-03-31T09:00:00Z")),
    ).toMatchObject({
      previousSince: "2026-02-01",
      previousUntil: "2026-02-28",
      previousSameSpanUntil: "2026-02-28",
    });
  });

  it("takes 90 days and the 90 before them", () => {
    expect(spendRanges("90d", new Date("2026-12-10T12:00:00Z"))).toEqual({
      since: "2026-09-12",
      until: "2026-12-10",
      previousSince: "2026-06-14",
      previousUntil: "2026-09-11",
      previousSameSpanUntil: "2026-09-11",
    });
  });

  it("takes twelve calendar months, this one included", () => {
    expect(spendRanges("months", new Date("2026-12-10T12:00:00Z"))).toEqual({
      since: "2026-01-01",
      until: "2026-12-10",
      previousSince: null,
      previousUntil: null,
      previousSameSpanUntil: null,
    });
    expect(spendRanges("months", new Date("2027-02-01T00:00:00Z")).since).toBe(
      "2026-03-01",
    );
  });
});

describe("isProjectSpendPeriod", () => {
  it("knows month, 90d and months only", () => {
    expect(isProjectSpendPeriod("month")).toBe(true);
    expect(isProjectSpendPeriod("90d")).toBe(true);
    expect(isProjectSpendPeriod("months")).toBe(true);
    expect(isProjectSpendPeriod("today")).toBe(false);
  });
});

describe("forecastMonth", () => {
  it("adds the rate of the last full days to every day still to come", () => {
    // 10 Dec, so 9 full days and a running one: 10 + 10 + … + 10 = 90 + 4.
    const days = [...Array(9).fill(10), 4];
    expect(forecastMonth(days, "2026-12-10")).toBe(94 + 10 * 21);
  });

  it("averages only the last seven full days", () => {
    const days = [100, 100, 1, 1, 1, 1, 1, 1, 1, 0];
    expect(forecastMonth(days, "2026-12-10")).toBe(Math.round(207 + 1 * 21));
  });

  it("has nothing to go on before a day has passed", () => {
    expect(forecastMonth([3], "2026-12-01")).toBeNull();
  });
});

describe("buildProjectSpendHistory", () => {
  const base = {
    period: "month" as const,
    since: "2026-12-01",
    until: "2026-12-04",
    previousSince: "2026-11-01",
    previousUntil: "2026-11-30",
    previousSameSpanUntil: "2026-11-04",
    recordedSince: "2026-11-20",
  };

  it("fills every day, splits it by feature and counts the same span before", () => {
    const history = buildProjectSpendHistory({
      ...base,
      rows: [
        row("2026-12-01", "rank_tracking", 10),
        row("2026-12-03", "rank_tracking", 20),
        row("2026-12-03", "backlinks", 2),
      ],
      previousRows: [
        row("2026-11-03", "rank_tracking", 40),
        row("2026-11-20", "rank_tracking", 7),
      ],
    });

    expect(history.calls).toBe(32);
    expect(history.days).toEqual([
      { day: "2026-12-01", calls: 10, byFeature: { rank_tracking: 10 } },
      { day: "2026-12-02", calls: 0, byFeature: {} },
      {
        day: "2026-12-03",
        calls: 22,
        byFeature: { rank_tracking: 20, backlinks: 2 },
      },
      { day: "2026-12-04", calls: 0, byFeature: {} },
    ]);
    expect(history.features).toEqual([
      { feature: "rank_tracking", calls: 30, previousCalls: 40 },
      { feature: "backlinks", calls: 2, previousCalls: 0 },
    ]);
    /* The whole month before is there to lay over the days, 7 later included. */
    expect(history.previousDays).toHaveLength(30);
    expect(history.previousDays[19]).toEqual({ day: "2026-11-20", calls: 7 });
    expect(history.months).toEqual([]);
    expect(history.forecast).toBe(Math.round(32 + (32 / 3) * 27));
  });

  it("has no previous days when nothing was booked then", () => {
    const history = buildProjectSpendHistory({
      ...base,
      rows: [row("2026-12-01", "rank_tracking", 1)],
      previousRows: [],
    });
    expect(history.previousDays).toEqual([]);
    expect(history.features[0]!.previousCalls).toBe(0);
  });

  it("names a feature that was only used before, with no units now", () => {
    const history = buildProjectSpendHistory({
      ...base,
      rows: [],
      previousRows: [row("2026-11-02", "backlinks", 4)],
    });
    expect(history.calls).toBe(0);
    expect(history.features).toEqual([
      { feature: "backlinks", calls: 0, previousCalls: 4 },
    ]);
  });

  it("orders by units, most first", () => {
    const history = buildProjectSpendHistory({
      ...base,
      rows: [
        row("2026-12-01", "backlinks", 2),
        row("2026-12-01", "rank_tracking", 30),
      ],
      previousRows: [],
    });
    expect(history.features.map((f) => f.feature)).toEqual([
      "rank_tracking",
      "backlinks",
    ]);
  });

  it("gives no forecast for 90 days", () => {
    expect(
      buildProjectSpendHistory({
        ...base,
        period: "90d",
        rows: [row("2026-12-01", "rank_tracking", 5)],
        previousRows: [],
      }).forecast,
    ).toBeNull();
  });

  it("adds up per calendar month from the first booking on", () => {
    const history = buildProjectSpendHistory({
      period: "months",
      since: "2026-01-01",
      until: "2026-12-10",
      previousSince: null,
      previousUntil: null,
      previousSameSpanUntil: null,
      recordedSince: "2026-10-05",
      rows: [
        row("2026-10-05", "rank_tracking", 3),
        row("2026-10-20", "backlinks", 1),
        row("2026-12-02", "rank_tracking", 6),
      ],
      previousRows: [],
    });

    expect(history.since).toBe("2026-10-01");
    expect(history.days).toEqual([]);
    expect(history.months).toEqual([
      {
        month: "2026-10",
        calls: 4,
        byFeature: { rank_tracking: 3, backlinks: 1 },
      },
      { month: "2026-11", calls: 0, byFeature: {} },
      { month: "2026-12", calls: 6, byFeature: { rank_tracking: 6 } },
    ]);
    expect(history.calls).toBe(10);
    expect(history.forecast).toBeNull();
  });

  it("shows the current month alone before anything was booked", () => {
    const history = buildProjectSpendHistory({
      period: "months",
      since: "2026-01-01",
      until: "2026-12-10",
      previousSince: null,
      previousUntil: null,
      previousSameSpanUntil: null,
      recordedSince: null,
      rows: [],
      previousRows: [],
    });
    expect(history.months.map((m) => m.month)).toEqual(["2026-12"]);
  });
});
