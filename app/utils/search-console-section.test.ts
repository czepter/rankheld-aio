import { describe, expect, it } from "vitest";

import type {
  ProjectOverviewData,
  ProjectPageListItem,
  QueryRow,
} from "~/composables/useProjectData";
import {
  fullStop,
  clicksPerDay,
  EMPTY_PERIOD,
  extraKpis,
  LOSSES_VIEW,
  lossRows,
  positionBars,
  queryView,
  positionComparisonAvailable,
  searchConsoleStrip,
  TOP10_INFO,
  topPageRows,
} from "./search-console-section";
import { germanT } from "../test/locale-t";

const point = (date: string, extra = {}) => ({
  date,
  clicks: 10,
  impressions: 200,
  ctr: 0.05,
  position: 8,
  keywordsTop1: 1,
  keywordsTop3: 2,
  keywordsTop10: 3,
  pagesTop10: 1,
  newKeywords: 0,
  newPages: 0,
  ...extra,
});

const overview = (extra: Partial<ProjectOverviewData> = {}) =>
  ({
    totalClicks: 34686,
    totalImpressions: 900_000,
    avgCtr: 0.0302,
    avgPosition: 12.4,
    clicksDeltaPercent: 12.4,
    impressionsDeltaPercent: 8.1,
    ctrDeltaPoints: 0.1,
    positionDelta: -0.8,
    keywordsTop1Total: 14,
    keywordsTop1Delta: 3,
    keywordsTop3Total: 47,
    keywordsTop3Delta: -2,
    keywordsTop10Total: 128,
    keywordsTop10Delta: 11,
    pagesTop10Total: 62,
    pagesTop10Delta: 0,
    newKeywordsTotal: 9,
    newKeywordsDelta: 9,
    newPagesTotal: 2,
    newPagesDelta: 1,
    trend: [point("2026-11-26"), point("2026-11-28")],
    ...extra,
  }) as ProjectOverviewData;

/* An empty comparison window: the server subtracts from nothing. */
const uncompared = () =>
  overview({
    clicksDeltaPercent: null,
    impressionsDeltaPercent: null,
    ctrDeltaPoints: null,
    positionDelta: null,
    keywordsTop1Delta: 14,
    keywordsTop3Delta: 47,
    keywordsTop10Delta: 128,
    pagesTop10Delta: 62,
    newKeywordsDelta: 9,
    newPagesDelta: 2,
  });

const window = { startDate: "2026-11-25", endDate: "2026-11-29" };

describe("Search Console KPI strip", () => {
  it("shows four numbers and the queries in the top 10", () => {
    const kpis = searchConsoleStrip(germanT, "ready", overview(), window);

    expect(kpis.map((kpi) => [kpi.label, kpi.value, kpi.change])).toEqual([
      ["Klicks", "34.686", "+12,4 %"],
      ["Impressionen", "900.000", "+8,1 %"],
      ["CTR", "3,02", "+0,1 Punkte"],
      ["Ø Position", "12,4", "0,8 besser"],
      ["Suchanfragen in den Top 10", "128", "+11"],
    ]);
    expect(kpis[4]!.info).toBe(TOP10_INFO);
    expect(kpis[4]!.tone).toBe("better");
  });

  it("shows no change when the comparison window is empty", () => {
    const kpis = searchConsoleStrip(germanT, "ready", uncompared(), window);

    expect(kpis.map((kpi) => kpi.change)).toEqual(Array(5).fill(null));
    expect(kpis.map((kpi) => kpi.tone)).toEqual(Array(5).fill("neutral"));
  });

  it("claims no position change without a position now", () => {
    const kpis = searchConsoleStrip(
      germanT,
      "ready",
      overview({ avgPosition: 0, positionDelta: -12 }),
      window,
    );
    expect(kpis[3]).toMatchObject({
      value: "—",
      change: null,
      tone: "neutral",
    });
  });

  it("maps every day of the window, with gaps for unknown values", () => {
    const kpis = searchConsoleStrip(
      germanT,
      "ready",
      overview({
        trend: [
          point("2026-11-26", { position: 0, impressions: 0, clicks: 0 }),
          point("2026-11-28"),
        ],
      }),
      window,
    );
    const spark = new Map(kpis.map((kpi) => [kpi.key, kpi.spark]));

    expect(spark.get("clicks")).toEqual([null, 0, null, 10, null]);
    expect(spark.get("impressions")).toEqual([null, 0, null, 200, null]);
    expect(spark.get("ctr")).toEqual([null, null, null, 0.05, null]);
    expect(spark.get("position")).toEqual([null, null, null, 8, null]);
    expect(spark.get("queriesTop10")).toEqual([null, 3, null, 3, null]);
    expect(kpis.filter((kpi) => kpi.sparkInverted).map((k) => k.key)).toEqual([
      "position",
    ]);
  });

  it("keeps only labels while loading, failed or without data", () => {
    for (const [state, data, note] of [
      ["loading", null, "Lädt …"],
      ["failed", null, "Konnte nicht geladen werden."],
      ["failed", overview(), "Konnte nicht geladen werden."],
      ["ready", overview({ trend: [] }), EMPTY_PERIOD],
    ] as const) {
      const kpis = searchConsoleStrip(germanT, state, data, window);
      expect(kpis).toHaveLength(5);
      for (const kpi of kpis) {
        expect(kpi).toMatchObject({ value: "—", change: null, note });
        expect(kpi.unit).toBeUndefined();
        expect(kpi.spark).toBeUndefined();
      }
    }
  });
});

describe("further counts", () => {
  it("keeps the five counts no other page has, with real changes", () => {
    expect(
      extraKpis(overview(), window).map((kpi) => [
        kpi.label,
        kpi.value,
        kpi.change,
        kpi.tone,
      ]),
    ).toEqual([
      ["Keywords Top 1", "14", "+3", "better"],
      ["Keywords Top 3", "47", "−2", "worse"],
      ["Seiten Top 10", "62", "±0", "neutral"],
      ["Neue Keywords", "9", "+9", "better"],
      ["Neue Seiten", "2", "+1", "better"],
    ]);
  });

  it("explains the best-day counts in the label's tooltip", () => {
    expect(extraKpis(overview(), window).map((kpi) => kpi.info)).toEqual([
      "An mindestens einem Tag im Zeitraum.",
      "An mindestens einem Tag im Zeitraum.",
      "An mindestens einem Tag im Zeitraum.",
      undefined,
      undefined,
    ]);
  });

  it("drops every change when the comparison window is empty", () => {
    expect(extraKpis(uncompared(), window).map((kpi) => kpi.change)).toEqual(
      Array(5).fill(null),
    );
  });

  it("draws each count over the window, a day without data being a gap", () => {
    const trend = [
      point("2026-11-26", { keywordsTop1: 4, newPages: 2 }),
      point("2026-11-28", { keywordsTop1: 6, newPages: 0 }),
    ];
    const kpis = extraKpis(overview({ trend }), window);
    const spark = (key: string) => kpis.find((kpi) => kpi.key === key)?.spark;
    expect(spark("keywordsTop1")).toEqual([null, 4, null, 6, null]);
    expect(spark("newPages")).toEqual([null, 2, null, 0, null]);
    expect(kpis.every((kpi) => kpi.spark?.length === 5)).toBe(true);
  });

  it("lists no zeros for a period without any data", () => {
    const nothing = overview({
      trend: [],
      keywordsTop1Total: 0,
      keywordsTop3Total: 0,
      pagesTop10Total: 0,
      newKeywordsTotal: 0,
      newPagesTotal: 0,
    });
    expect(extraKpis(nothing, window)).toEqual([]);
  });
});

describe("clicks per day and position", () => {
  it("holds every day, null where there is no data", () => {
    expect(
      clicksPerDay([point("2026-11-26", { clicks: 0 })], window).slice(0, 3),
    ).toEqual([
      { date: "2026-11-25", value: null },
      { date: "2026-11-26", value: 0 },
      { date: "2026-11-27", value: null },
    ]);
  });

  it("draws the five position steps from their clicks", () => {
    const bars = positionBars(
      ["top3", "top4to10", "top11to20", "top21to50", "top51plus"].map(
        (bucket, n) => ({ bucket, queries: 5, clicks: n, impressions: 9 }),
      ),
    );
    expect(bars.map((bar) => bar.label)).toEqual([
      "1–3",
      "4–10",
      "11–20",
      "21–50",
      "51+",
    ]);
    expect(bars[1]!.text).toBe("Position 4–10: 1 Klick");
    expect(bars.map((bar) => bar.values)).toEqual([[0], [1], [2], [3], [4]]);
  });
});

describe("position losses", () => {
  const query = (id: string, extra: Partial<QueryRow>): QueryRow => ({
    id,
    query: id,
    firstSeenDate: null,
    lastSeenDate: null,
    targetPage: null,
    targetStatus: "unset",
    clicks: 50,
    impressions: 100,
    ctr: 50,
    position: 7.8,
    change: -1,
    ...extra,
  });

  it("takes real declines with clicks, the largest first, four of them", () => {
    const rows = lossRows(germanT, [
      query("synthetic", { change: -9, isSynthetic: true }),
      query("unchanged", { change: 0 }),
      query("better", { change: 4 }),
      query("unknown", { change: null }),
      query("no clicks", { change: -8, clicks: 0 }),
      query("small", { change: -0.2 }),
      query("equal, few", { change: -3.7, clicks: 1 }),
      query("equal, many", { change: -3.7, clicks: 120 }),
      query("middle", { change: -2 }),
      query("largest", { change: -6 }),
    ]);

    expect(rows.map((row) => row.id)).toEqual([
      "largest",
      "equal, many",
      "equal, few",
      "middle",
    ]);
    expect(rows[1]).toMatchObject({
      secondary: "Ø Position 7,8 · 120 Klicks",
      value: "3,7 schlechter",
      tone: "worse",
    });
    expect(rows[2]!.secondary).toContain("1 Klick");
  });

  it("is only comparable when both halves lie in the window and have data", () => {
    const today = "2026-11-30";
    const check = (
      startDate: string,
      endDate: string,
      through: string | null,
    ) => positionComparisonAvailable({ startDate, endDate }, through, today);

    /* The default three months, data two days behind. */
    expect(check("2026-08-31", today, "2026-11-28")).toBe(true);
    expect(check("2026-11-16", today, "2026-11-23")).toBe(true);
    /* A custom window in the past. */
    expect(check("2026-09-01", "2026-09-30", "2026-11-28")).toBe(false);
    /* Starting five days ago, so there is nothing before. */
    expect(check("2026-11-25", today, "2026-11-28")).toBe(false);
    expect(check("2026-11-17", today, "2026-11-28")).toBe(false);
    /* Stale or missing data. */
    expect(check("2026-08-31", today, "2026-11-22")).toBe(false);
    expect(check("2026-08-31", today, null)).toBe(false);
    /* A window ending before the newest data day cuts the recent half. */
    expect(check("2026-08-31", "2026-11-27", "2026-11-28")).toBe(false);
  });
});

describe("query list views", () => {
  const query = (id: string, extra: Partial<QueryRow>): QueryRow => ({
    id,
    query: id,
    firstSeenDate: null,
    lastSeenDate: null,
    targetPage: null,
    targetStatus: "unset",
    clicks: 50,
    impressions: 100,
    ctr: 50,
    position: 7.8,
    change: -1,
    ...extra,
  });

  it("puts a query into exactly the step the overview counts it in", () => {
    const rows = [3, 3.01, 10, 10.5, 20, 50, 50.2, 120].map((position) =>
      query(String(position), { position }),
    );
    const steps = [
      "top3",
      "top4to10",
      "top11to20",
      "top21to50",
      "top51plus",
    ].map((key) =>
      rows.filter(queryView(key)!.matches).map((row) => row.position),
    );

    expect(steps).toEqual([[3], [3.01, 10], [10.5, 20], [50], [50.2, 120]]);
    expect(rows.filter(queryView("top3")!.matches)).toHaveLength(1);
    expect(queryView("top3")!.matches(query("none", { position: null }))).toBe(
      false,
    );
  });

  it("lists the losses as the overview does, the largest first", () => {
    const view = queryView(LOSSES_VIEW)!;
    const rows = [
      query("small", { change: -1 }),
      query("synthetic", { change: -9, isSynthetic: true }),
      query("no clicks", { change: -8, clicks: 0 }),
      query("better", { change: 4 }),
      query("largest", { change: -6 }),
    ]
      .filter(view.matches)
      .sort(view.sort);

    expect(rows.map((row) => row.id)).toEqual(["largest", "small"]);
  });

  it("knows no view for an unknown value", () => {
    expect(queryView("bogus")).toBeNull();
    expect(queryView(undefined)).toBeNull();
  });
});

describe("top pages", () => {
  const page = (id: string, clicks: number): ProjectPageListItem => ({
    id,
    url: `https://www.example.com/${id}`,
    clicks,
    impressions: 1000,
    ctr: 4.14,
    position: 3,
    change: 99,
  });

  it("takes four pages with clicks, relative to the first", () => {
    const rows = topPageRows(
      [
        page("c", 10),
        page("", 999),
        page("zero", 0),
        page("a", 8214),
        page("b", 4107),
        page("d", 5),
        page("e", 1),
      ],
      "example.com",
    );

    expect(rows.map((row) => row.id)).toEqual(["a", "b", "c", "d"]);
    expect(rows[0]).toMatchObject({
      path: "/a",
      secondary: "8.214 Klicks · CTR 4,1 %",
      pct: 100,
    });
    expect(rows[1]!.pct).toBe(50);
    /* The position change is no click change and is not shown. */
    expect(JSON.stringify(rows)).not.toContain("99");
    expect(topPageRows([page("zero", 0)], "example.com")).toEqual([]);
  });
});

describe("a sentence that ends in a date", () => {
  it("gets one period, also after an abbreviated month", () => {
    expect(fullStop("vom 2. Sept. bis 1. Dez.")).toBe(
      "vom 2. Sept. bis 1. Dez.",
    );
    expect(fullStop("vom 2. März bis 31. Mai")).toBe(
      "vom 2. März bis 31. Mai.",
    );
  });
});
