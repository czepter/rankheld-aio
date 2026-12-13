import { describe, expect, it } from "vitest";

import { indexLandingTotals } from "#server/services/performance/landing-values";
import {
  compareQueryPages,
  dailyPositions,
  lookupRange,
  requestedRange,
  resolveWindow,
  scoreStrikingQueries,
  shapeRows,
  sortStrikingQueries,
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

describe("compareQueryPages", () => {
  const page = (url: string, impressions: number, clicks: number) => ({
    url,
    impressions,
    clicks,
    position: 9,
  });

  it("orders by impressions, then clicks, then the smaller URL", () => {
    const pages = [
      page("https://x.test/low", 10, 9),
      page("https://x.test/z", 100, 5),
      page("https://x.test/m", 100, 5),
      page("https://x.test/clicked", 100, 6),
      page("https://x.test/high", 500, 1),
    ];

    expect([...pages].sort(compareQueryPages).map((row) => row.url)).toEqual([
      "https://x.test/high",
      "https://x.test/clicked",
      "https://x.test/m",
      "https://x.test/z",
      "https://x.test/low",
    ]);
  });
});

describe("dailyPositions", () => {
  it("gives every day of the window, null without data, weighted across properties", () => {
    expect(
      dailyPositions({ startDate: "2026-07-01", endDate: "2026-07-03" }, [
        { date: "2026-07-01", position: 8, impressions: 300 },
        { date: "2026-07-01", position: 12, impressions: 100 },
        { date: "2026-07-03", position: 6.666, impressions: 0 },
      ]),
    ).toEqual([
      { date: "2026-07-01", position: 9 },
      { date: "2026-07-02", position: null },
      { date: "2026-07-03", position: 6.67 },
    ]);
  });
});

/** Landing values from (path, key events, sessions, engaged) rows. */
const values = (
  rows: [string, number, number?, number?][],
  engagementCapable = true,
) =>
  indexLandingTotals(
    rows.map(([landingPath, keyEvents, sessions = 100, engaged = 50]) => ({
      host: "x.test",
      landingPath,
      sessions,
      engagedSessions: engaged,
      keyEvents,
    })),
    engagementCapable,
  );

const match = (
  query: string,
  impressions: number,
  position: number,
  page: string | null = null,
  extra: { clicks?: number; previousPosition?: number | null } = {},
) => ({
  query,
  clicks: extra.clicks ?? 0,
  impressions,
  position,
  previousPosition: extra.previousPosition ?? null,
  bestPageUrl: page === null ? null : `https://x.test${page}`,
  bestPageImpressions: page === null ? null : impressions,
});

/** The three rows of the page-score acceptance example. */
const EXAMPLE = [
  match("a", 1000, 12, "/a"),
  match("b", 500, 4, "/b"),
  match("c", 500, 20, "/unmatched"),
];

const byQuery = <T extends { query: string }>(rows: T[]) =>
  Object.fromEntries(rows.map((row) => [row.query, row]));

describe("scoreStrikingQueries", () => {
  it("weighs demand 50, value 30, reachability 20, with percentiles over all matches", () => {
    const rows = byQuery(
      scoreStrikingQueries(EXAMPLE, {
        values: values([
          ["/a", 0],
          ["/b", 10],
        ]),
        analyticsConnected: true,
      }),
    );

    expect([rows.a!.score, rows.b!.score, rows.c!.score]).toEqual([59, 56, 20]);
    expect(rows.a!.demandPct).toBeCloseTo(0.833, 3);
    expect(rows.b!.demandPct).toBeCloseTo(0.333, 3);
    expect(rows.a!.valuePct).toBe(0.25);
    expect(rows.b!.valuePct).toBe(0.75);
    expect(rows.b!.reachPct).toBeCloseTo(0.833, 3);
  });

  it("leaves a query without a matched page at value 0 and out of the value population", () => {
    const rows = byQuery(
      scoreStrikingQueries([...EXAMPLE, match("d", 500, 20)], {
        values: values([
          ["/a", 0],
          ["/b", 10],
        ]),
        analyticsConnected: true,
      }),
    );

    expect(rows.c).toMatchObject({
      valueRaw: null,
      valuePct: null,
      valueMissingReason: "no_landing_page",
    });
    // No query-and-page row at all reads the same.
    expect(rows.d).toMatchObject({
      valueRaw: null,
      valuePct: null,
      valueMissingReason: "no_landing_page",
    });
    // Still the percentiles of the two queries that have a value.
    expect(rows.a!.valuePct).toBe(0.25);
    expect(rows.b!.valuePct).toBe(0.75);
  });

  it("uses demand 70 and reachability 30 without analytics", () => {
    const rows = byQuery(
      scoreStrikingQueries(EXAMPLE, {
        values: null,
        analyticsConnected: false,
      }),
    );

    expect([rows.a!.score, rows.b!.score, rows.c!.score]).toEqual([73, 48, 28]);
    for (const row of Object.values(rows)) {
      expect(row).toMatchObject({
        valueRaw: null,
        valuePct: null,
        valueMissingReason: "analytics_not_connected",
      });
    }
  });

  it("falls back to the engagement rate without a key event, and says when sessions are too few", () => {
    const landing = values([
      ["/a", 0, 100, 80],
      ["/b", 0, 9, 9],
    ]);
    const rows = byQuery(
      scoreStrikingQueries(EXAMPLE, {
        values: landing,
        analyticsConnected: true,
      }),
    );

    expect(landing.valueBasis).toBe("engagement_rate");
    expect(rows.a).toMatchObject({ valueRaw: 0.8, valueMissingReason: null });
    expect(rows.b).toMatchObject({
      valueRaw: null,
      valueMissingReason: "too_few_sessions",
    });
  });
});

describe("indexLandingTotals", () => {
  it("sums the spellings of one URL", () => {
    const landing = values([
      ["/Blog", 2],
      ["/blog/", 3],
    ]);

    expect(landing.valueBasis).toBe("key_events");
    expect(
      landing.totalsOfUrl("http://www.x.test/blog?utm=1#top"),
    ).toMatchObject({ keyEvents: 5, sessions: 200 });
    expect(landing.totalsOfUrl("https://x.test/other")).toBeNull();
    expect(landing.totalsOfUrl("not a url")).toBeNull();
  });

  it("asks the source's capability when the window has no row", () => {
    expect(values([], true).valueBasis).toBe("engagement_rate");
    expect(values([], false).valueBasis).toBe("visits");
  });
});

describe("sortStrikingQueries", () => {
  const rows = scoreStrikingQueries(
    [
      match("gained", 100, 8, null, { clicks: 50, previousPosition: 12 }),
      match("lost", 900, 6, null, { clicks: 9, previousPosition: 5 }),
      match("new", 400, 15, null, { clicks: 100 }),
    ],
    { values: null, analyticsConnected: false },
  );
  const order = (sort: Parameters<typeof sortStrikingQueries>[1]) =>
    sortStrikingQueries(rows, sort).map((row) => row.query);

  it.each([
    ["score", ["lost", "new", "gained"]],
    ["impressions", ["lost", "new", "gained"]],
    ["clicks", ["new", "gained", "lost"]],
    ["ctr", ["gained", "new", "lost"]],
    ["position", ["lost", "gained", "new"]],
    ["trend", ["gained", "lost", "new"]],
  ] as const)("sorts by %s", (sort, expected) => {
    expect(order(sort)).toEqual(expected);
  });

  it("breaks ties by score, impressions and query, whatever the input order", () => {
    const tied = scoreStrikingQueries(
      [match("b", 100, 9), match("a", 100, 9), match("c", 100, 9)],
      { values: null, analyticsConnected: false },
    );

    // None has a trend: the key itself is equal for all three.
    for (const input of [tied, [...tied].reverse()]) {
      expect(
        sortStrikingQueries(input, "trend").map((row) => row.query),
      ).toEqual(["a", "b", "c"]);
    }
  });
});

describe("shapeRows", () => {
  const shape = (
    matches: Parameters<typeof scoreStrikingQueries>[0],
    landing: ReturnType<typeof values> | null = null,
    ids = new Map<string, string>(),
  ) =>
    shapeRows({
      rows: scoreStrikingQueries(matches, {
        values: landing,
        analyticsConnected: landing !== null,
      }),
      values: landing,
      idByNormalizedQuery: ids,
    });

  it("derives the CTR in percent from the sums and rounds the position", () => {
    const [row] = shape([match("a", 3, 8.123456, null, { clicks: 1 })]);

    expect(row).toMatchObject({ ctr: 33.33, position: 8.12 });
  });

  it("signs the trend as previous minus current: positive is better", () => {
    const rows = shape([
      match("up", 50, 8.1, null, { previousPosition: 12.5 }),
      match("down", 40, 8.1, null, { previousPosition: 6 }),
      match("same", 30, 8.1, null, { previousPosition: 8.1 }),
      match("new", 20, 8.1),
    ]);

    expect(rows.map((row) => row.change)).toEqual([4.4, -2.1, 0, null]);
    expect(Object.is(rows[2]!.change, 0)).toBe(true);
  });

  it("accepts numeric strings from the database", () => {
    const [row] = shape([
      {
        query: "a",
        clicks: "30",
        impressions: "1000",
        position: "8",
        previousPosition: "10",
        bestPageUrl: "https://x.test/a",
        bestPageImpressions: "900",
      },
    ]);

    expect(row).toMatchObject({
      clicks: 30,
      impressions: 1000,
      position: 8,
      change: 2,
      bestPage: { url: "https://x.test/a", impressions: 900 },
    });
  });

  it("gives raw value, percentile, weight and points of every part", () => {
    const [row] = shape(
      EXAMPLE,
      values([
        ["/a", 0],
        ["/b", 10],
      ]),
    );

    expect(row).toMatchObject({
      score: 59,
      demand: {
        raw: 1000,
        percentile: 0.8333,
        weight: 0.5,
        points: 41.6667,
      },
      value: {
        raw: 0,
        basis: "key_events",
        percentile: 0.25,
        weight: 0.3,
        points: 7.5,
      },
      reachability: { raw: 0.5294, percentile: 0.5, weight: 0.2, points: 10 },
      valueMissing: false,
      valueMissingReason: null,
    });
  });

  it("has an empty value part with weight 0 without analytics", () => {
    const [row] = shape(EXAMPLE);

    expect(row?.value).toEqual({
      raw: null,
      basis: null,
      percentile: null,
      weight: 0,
      points: 0,
    });
    expect(row).toMatchObject({
      valueMissing: true,
      valueMissingReason: "analytics_not_connected",
    });
  });

  it("attaches the keyword id by normalized query and leaves it null when unknown", () => {
    const rows = shape(
      [match("Alpha  Beta", 20, 9), match("gamma", 20, 9)],
      null,
      new Map([["alpha beta", "kq_1"]]),
    );

    expect(rows.map((row) => row.id)).toEqual(["kq_1", null]);
    expect(rows[1]?.bestPage).toBeNull();
  });
});
