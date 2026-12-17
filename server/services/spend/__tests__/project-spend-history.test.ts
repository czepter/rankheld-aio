import { describe, expect, it, vi } from "vitest";

// Shaping only; the loaders that read the database are not under test here.
vi.mock("#server/repositories/provider-cost.repo", () => ({}));
vi.mock("#server/repositories/project-spend-limit.repo", () => ({}));
vi.mock("#server/repositories/spend-reservation.repo", () => ({}));
vi.mock("#server/services/settings/instance-settings", () => ({}));
vi.mock("#server/services/projects/ownership", () => ({}));

const { buildProjectSpendHistory, isProjectSpendPeriod, spendRanges } =
  await import("../project-spend-history");

const row = (
  day: string,
  feature: string,
  chargedUsd: number,
  calls: number,
  cachedCalls = 0,
) => ({ day, feature, chargedUsd, calls, cachedCalls });

describe("spendRanges", () => {
  it("takes the month so far and the whole month before", () => {
    expect(spendRanges("month", new Date("2026-12-10T12:00:00Z"))).toEqual({
      since: "2026-12-01",
      until: "2026-12-10",
      previousSince: "2026-11-01",
      previousUntil: "2026-11-30",
    });
    expect(
      spendRanges("month", new Date("2027-01-03T00:00:00Z")),
    ).toMatchObject({
      previousSince: "2026-12-01",
      previousUntil: "2026-12-31",
    });
  });

  it("takes 90 days and the 90 before them", () => {
    expect(spendRanges("90d", new Date("2026-12-10T12:00:00Z"))).toEqual({
      since: "2026-09-12",
      until: "2026-12-10",
      previousSince: "2026-06-14",
      previousUntil: "2026-09-11",
    });
  });
});

describe("isProjectSpendPeriod", () => {
  it("knows month and 90d only", () => {
    expect(isProjectSpendPeriod("month")).toBe(true);
    expect(isProjectSpendPeriod("90d")).toBe(true);
    expect(isProjectSpendPeriod("today")).toBe(false);
  });
});

describe("buildProjectSpendHistory", () => {
  const base = {
    period: "month" as const,
    since: "2026-12-01",
    until: "2026-12-04",
    recordedSince: "2026-11-20",
    showAmounts: true,
  };

  it("fills every day, sums per feature and compares with the period before", () => {
    const history = buildProjectSpendHistory({
      ...base,
      rows: [
        row("2026-12-01", "rank_tracking", 0.1, 10, 2),
        row("2026-12-03", "rank_tracking", 0.2, 20, 4),
        row("2026-12-03", "backlinks", 0.5, 2),
      ],
      previousRows: [row("2026-11-10", "rank_tracking", 0.4, 40)],
    });

    expect(history.totalUsd).toBe(0.8);
    expect(history.calls).toBe(32);
    expect(history.cachedCalls).toBe(6);
    expect(history.days).toEqual([
      { day: "2026-12-01", usd: 0.1, calls: 10 },
      { day: "2026-12-02", usd: 0, calls: 0 },
      { day: "2026-12-03", usd: 0.7, calls: 22 },
      { day: "2026-12-04", usd: 0, calls: 0 },
    ]);
    expect(history.features).toEqual([
      { feature: "backlinks", calls: 2, cachedCalls: 0, amountUsd: 0.5 },
      { feature: "rank_tracking", calls: 30, cachedCalls: 6, amountUsd: 0.3 },
    ]);
    expect(history.previous).toEqual({ totalUsd: 0.4, calls: 40 });
  });

  it("has no previous period when nothing was booked then", () => {
    expect(
      buildProjectSpendHistory({ ...base, rows: [], previousRows: [] })
        .previous,
    ).toBeNull();
  });

  it("carries no amount while owners may not see them, and orders by calls", () => {
    const history = buildProjectSpendHistory({
      ...base,
      showAmounts: false,
      rows: [
        row("2026-12-01", "backlinks", 5, 2),
        row("2026-12-01", "rank_tracking", 0.1, 30),
      ],
      previousRows: [row("2026-11-10", "rank_tracking", 0.4, 40)],
    });

    expect(history.amountsVisible).toBe(false);
    expect(history.totalUsd).toBeNull();
    expect(history.previous).toEqual({ totalUsd: null, calls: 40 });
    expect(history.days.every((day) => day.usd === null)).toBe(true);
    expect(history.features.map((f) => f.feature)).toEqual([
      "rank_tracking",
      "backlinks",
    ]);
    expect(history.features.every((f) => f.amountUsd === null)).toBe(true);
  });
});
