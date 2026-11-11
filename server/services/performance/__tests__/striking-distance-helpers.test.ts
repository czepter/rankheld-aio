import { describe, expect, it } from "vitest";

import {
  lookupRange,
  pickBestPages,
  requestedRange,
  resolveWindow,
  shapeRows,
  type StrikingDistanceFilters,
} from "#server/services/performance/striking-distance-helpers";

const TODAY = new Date("2026-11-10T09:30:00Z");

const filters = (
  overrides: Partial<StrikingDistanceFilters> = {},
): StrikingDistanceFilters => ({
  country: "all",
  compare: "previous",
  startDate: null,
  endDate: null,
  ...overrides,
});

const daysInclusive = (startDate: string, endDate: string) =>
  Math.round(
    (new Date(`${endDate}T00:00:00Z`).getTime() -
      new Date(`${startDate}T00:00:00Z`).getTime()) /
      86_400_000,
  ) + 1;

describe("requestedRange", () => {
  it("falls back to the last 28 days when the caller names no dates", () => {
    expect(requestedRange(filters(), TODAY)).toEqual({
      startDate: "2026-10-14",
      endDate: "2026-11-10",
    });
  });

  it("uses the dates it is given", () => {
    expect(
      requestedRange(
        filters({ startDate: "2026-09-01", endDate: "2026-09-30" }),
        TODAY,
      ),
    ).toEqual({ startDate: "2026-09-01", endDate: "2026-09-30" });
  });

  it("treats a half-specified range as no range", () => {
    expect(requestedRange(filters({ startDate: "2026-09-01" }), TODAY)).toEqual(
      { startDate: "2026-10-14", endDate: "2026-11-10" },
    );
  });
});

describe("lookupRange", () => {
  it("bounds the freshness lookup to 90 days before the end", () => {
    expect(
      lookupRange({ startDate: "2020-01-01", endDate: "2026-07-10" }),
    ).toEqual({ startDate: "2026-04-11", endDate: "2026-07-10" });
  });

  it("keeps a shorter range as it is", () => {
    expect(
      lookupRange({ startDate: "2026-07-01", endDate: "2026-07-10" }),
    ).toEqual({ startDate: "2026-07-01", endDate: "2026-07-10" });
  });
});

describe("resolveWindow", () => {
  it("returns null when the range holds no data at all", () => {
    expect(resolveWindow(filters(), null, TODAY)).toBeNull();
  });

  it("evaluates 28 days ending on the newest data day when no dates are given", () => {
    const resolved = resolveWindow(filters(), "2026-11-07", TODAY);

    expect(resolved?.window).toEqual({
      startDate: "2026-10-11",
      endDate: "2026-11-07",
    });
    expect(daysInclusive("2026-10-11", "2026-11-07")).toBe(28);
    expect(resolved?.windowClamped).toBe(false);
  });

  it("keeps the requested length when the data ends before the requested end", () => {
    const resolved = resolveWindow(
      filters({ startDate: "2026-07-01", endDate: "2026-07-10" }),
      "2026-07-08",
      TODAY,
    );

    expect(resolved?.window).toEqual({
      startDate: "2026-06-29",
      endDate: "2026-07-08",
    });
  });

  it("does not move a window whose end already has data", () => {
    const resolved = resolveWindow(
      filters({ startDate: "2026-07-01", endDate: "2026-07-10" }),
      "2026-07-10",
      TODAY,
    );

    expect(resolved?.window).toEqual({
      startDate: "2026-07-01",
      endDate: "2026-07-10",
    });
  });

  it("cuts a longer request to 90 days and reports it", () => {
    const resolved = resolveWindow(
      filters({ startDate: "2020-01-01", endDate: "2026-07-10" }),
      "2026-07-10",
      TODAY,
    );

    expect(resolved?.window).toEqual({
      startDate: "2026-04-12",
      endDate: "2026-07-10",
    });
    expect(daysInclusive("2026-04-12", "2026-07-10")).toBe(90);
    expect(resolved?.windowClamped).toBe(true);
  });

  it("does not report a request of exactly 90 days as clamped", () => {
    const resolved = resolveWindow(
      filters({ startDate: "2026-04-12", endDate: "2026-07-10" }),
      "2026-07-10",
      TODAY,
    );

    expect(resolved?.windowClamped).toBe(false);
  });

  it("compares against the equal-length window before it", () => {
    const resolved = resolveWindow(filters(), "2026-11-07", TODAY);

    expect(resolved?.comparisonWindow).toEqual({
      startDate: "2026-09-13",
      endDate: "2026-10-10",
    });
    expect(daysInclusive("2026-09-13", "2026-10-10")).toBe(28);
  });

  it("compares against the same dates a year earlier in year mode", () => {
    const resolved = resolveWindow(
      filters({ compare: "year" }),
      "2026-11-07",
      TODAY,
    );

    expect(resolved?.comparisonWindow).toEqual({
      startDate: "2025-10-11",
      endDate: "2025-11-07",
    });
  });
});

describe("pickBestPages", () => {
  it("picks the page with the most impressions per query", () => {
    const best = pickBestPages([
      { query: "a", pageUrl: "https://x.test/low", impressions: 10, clicks: 9 },
      {
        query: "a",
        pageUrl: "https://x.test/high",
        impressions: 500,
        clicks: 1,
      },
      { query: "b", pageUrl: "https://x.test/b", impressions: 7, clicks: 0 },
    ]);

    expect(best.get("a")).toEqual({
      url: "https://x.test/high",
      impressions: 500,
    });
    expect(best.get("b")).toEqual({ url: "https://x.test/b", impressions: 7 });
  });

  it("breaks an impressions tie by clicks, then by the smaller URL", () => {
    const byClicks = pickBestPages([
      { query: "a", pageUrl: "https://x.test/a", impressions: 100, clicks: 1 },
      { query: "a", pageUrl: "https://x.test/b", impressions: 100, clicks: 5 },
    ]);
    const byUrl = pickBestPages([
      { query: "a", pageUrl: "https://x.test/z", impressions: 100, clicks: 5 },
      { query: "a", pageUrl: "https://x.test/m", impressions: 100, clicks: 5 },
    ]);

    expect(byClicks.get("a")?.url).toBe("https://x.test/b");
    expect(byUrl.get("a")?.url).toBe("https://x.test/m");
  });

  it("does not depend on the input order", () => {
    const rows = [
      { query: "a", pageUrl: "https://x.test/1", impressions: 50, clicks: 2 },
      { query: "a", pageUrl: "https://x.test/2", impressions: 50, clicks: 2 },
      { query: "a", pageUrl: "https://x.test/3", impressions: 49, clicks: 9 },
    ];

    expect(pickBestPages(rows).get("a")).toEqual(
      pickBestPages([...rows].reverse()).get("a"),
    );
  });

  it("accepts numeric strings, which is what SUM() returns", () => {
    const best = pickBestPages([
      {
        query: "a",
        pageUrl: "https://x.test/1",
        impressions: "90",
        clicks: "1",
      },
      {
        query: "a",
        pageUrl: "https://x.test/2",
        impressions: "100",
        clicks: "0",
      },
    ]);

    expect(best.get("a")).toEqual({
      url: "https://x.test/2",
      impressions: 100,
    });
  });
});

describe("shapeRows", () => {
  const base = {
    current: [
      { query: "alpha", clicks: 30, impressions: 1000, position: 8.123456 },
    ],
    previousPositions: new Map<string, number>(),
    bestPages: new Map<string, { url: string; impressions: number }>(),
    idByNormalizedQuery: new Map<string, string>(),
  };

  it("derives the CTR in percent from the sums, with two decimals", () => {
    const [row] = shapeRows({
      ...base,
      current: [{ query: "alpha", clicks: 1, impressions: 3, position: 8 }],
    });

    expect(row?.ctr).toBe(33.33);
  });

  it("rounds the position to two decimals", () => {
    expect(shapeRows(base)[0]?.position).toBe(8.12);
  });

  it("signs the trend as previous minus current: positive is better", () => {
    const improved = shapeRows({
      ...base,
      previousPositions: new Map([["alpha", 12.5]]),
    });
    const worsened = shapeRows({
      ...base,
      previousPositions: new Map([["alpha", 6]]),
    });

    expect(improved[0]?.change).toBe(4.4);
    expect(worsened[0]?.change).toBe(-2.1);
  });

  it("returns null as the trend when there is no previous value", () => {
    expect(shapeRows(base)[0]?.change).toBeNull();
  });

  it("returns zero, not negative zero, for an unchanged position", () => {
    const [row] = shapeRows({
      ...base,
      previousPositions: new Map([["alpha", 8.123456]]),
    });

    expect(Object.is(row?.change, 0)).toBe(true);
  });

  it("accepts numeric strings from the database", () => {
    const [row] = shapeRows({
      ...base,
      current: [
        { query: "alpha", clicks: "30", impressions: "1000", position: "8" },
      ],
    });

    expect(row).toMatchObject({ clicks: 30, impressions: 1000, position: 8 });
  });

  it("attaches the best page and the keyword id, and leaves both null when unknown", () => {
    const rows = shapeRows({
      ...base,
      current: [
        { query: "Alpha  Beta", clicks: 1, impressions: 20, position: 9 },
        { query: "gamma", clicks: 1, impressions: 20, position: 9 },
      ],
      bestPages: new Map([
        ["Alpha  Beta", { url: "https://x.test/a", impressions: 20 }],
      ]),
      idByNormalizedQuery: new Map([["alpha beta", "kq_1"]]),
    });

    expect(rows[0]).toMatchObject({
      id: "kq_1",
      bestPage: { url: "https://x.test/a", impressions: 20 },
    });
    expect(rows[1]).toMatchObject({ id: null, bestPage: null });
  });

  it("keeps the order it is given", () => {
    const rows = shapeRows({
      ...base,
      current: [
        { query: "b", clicks: 0, impressions: 50, position: 9 },
        { query: "a", clicks: 0, impressions: 20, position: 9 },
      ],
    });

    expect(rows.map((row) => row.query)).toEqual(["b", "a"]);
  });
});
