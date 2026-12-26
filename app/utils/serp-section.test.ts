import { describe, expect, it } from "vitest";

import type { CompetitorBoard } from "~~/server/services/serp/competitor-board";
import type {
  SerpComparisonDeltas,
  SerpLatestDayBreakdown,
  SerpTrendPoint,
  TrackedKeywordDto,
} from "~~/shared/types/serp-rankings";
import de from "../../i18n/locales/de";
import { serpWeekOverWeek } from "./overview-serp";
import {
  distributionBars,
  formatVisibility,
  isoWeekNumber,
  keywordView,
  rollingVolatility,
  serpDayKpis,
  serpExtraKpis,
  serpFeatureRows,
  serpMovers,
  serpStrip,
  visibilityLines,
  weeklyDistribution,
  type Translate,
} from "./serp-section";
import { asOfLine } from "./as-of-line";
import {
  SCENARIO_EXPECTED,
  SCENARIO_KEYWORDS,
  scenarioMovement,
} from "~~/shared/utils/__fixtures__/rank-movement-scenario";

/* The German locale, with vue-i18n's two-form plural: " | ", first for 1. */
const t: Translate = (key, named = {}, plural) => {
  const message = key
    .split(".")
    .reduce<unknown>(
      (node, part) => (node as Record<string, unknown>)?.[part],
      de,
    );
  if (typeof message !== "string") throw new Error(`no text for ${key}`);
  const forms = message.split(" | ");
  const text = forms.length === 2 ? forms[plural === 1 ? 0 : 1]! : message;
  return text.replace(/\{(\w+)\}/g, (_, name: string) => String(named[name]));
};

/**
 * A tracked keyword as the server sends it: its `movement` follows its
 * `change` (both places known) unless the fixture names one (RANKH-148).
 */
const tracked = (fields: Partial<TrackedKeywordDto>) => {
  const position = fields.position ?? null;
  const change = fields.change ?? null;
  return {
    movement:
      change && position !== null
        ? { kind: "moved", from: position + change, to: position }
        : null,
    ...fields,
  } as TrackedKeywordDto;
};

const day = (
  date: string,
  trackedCount: number,
  extra: Partial<SerpTrendPoint> = {},
): SerpTrendPoint => ({
  date,
  trackedCount,
  rankingCount: 10,
  avgPosition: 8,
  top1: 2,
  top3: 4,
  top10: 7,
  pagesTop3: 2,
  pagesTop10: 3,
  visibilityScore: 30,
  unitCount: trackedCount,
  incompleteCount: 0,
  unknownCount: 0,
  measuredDepth: 100,
  ...extra,
});

const gap = (date: string, trackedCount: number) =>
  day(date, trackedCount, {
    rankingCount: null,
    top1: null,
    top3: null,
    top10: null,
    pagesTop3: null,
    pagesTop10: null,
    visibilityScore: null,
    avgPosition: null,
    unknownCount: 1,
  });

describe("ISO week numbers", () => {
  it("follows ISO 8601 across the turn of the year", () => {
    expect(isoWeekNumber("2026-11-30")).toBe(49);
    expect(isoWeekNumber("2025-12-28")).toBe(52);
    expect(isoWeekNumber("2025-12-29")).toBe(1);
    expect(isoWeekNumber("2026-01-01")).toBe(1);
    expect(isoWeekNumber("2026-12-31")).toBe(53);
    expect(isoWeekNumber("2027-01-03")).toBe(53);
    expect(isoWeekNumber("2027-01-04")).toBe(1);
  });
});

describe("ranking distribution per week", () => {
  const weeks = weeklyDistribution([
    /* Week 45: the newer of two fullest days. */
    day("2026-11-02", 20, { top3: 1 }),
    day("2026-11-04", 20, { top3: 3 }),
    /* A newer but thinner day does not win. */
    day("2026-11-06", 18, { top3: 5 }),
    /* Week 46 only measured a few keywords, and is drawn all the same. */
    day("2026-11-10", 3, { rankingCount: 2, top3: 1, top10: 2 }),
    /* Week 47 has no point at all; week 48 only a day with unknowns. */
    gap("2026-11-24", 20),
    /* Week 49. */
    day("2026-11-30", 18, { rankingCount: 12, top3: 3, top10: 8 }),
  ]);

  it("covers every week from the first to the last measured one", () => {
    expect(weeks.map((week) => week.week)).toEqual([45, 46, 47, 48, 49]);
  });

  it("shows the newest complete day in the week of that day", () => {
    const newest = weeklyDistribution([
      day("2026-11-10", 20, { top3: 3 }),
      day("2026-11-12", 18, { top3: 5 }),
      gap("2026-11-13", 20),
    ]);
    expect(newest[0]).toMatchObject({ day: "2026-11-12", measured: 18 });
  });

  it("takes the day with the most keywords, the newest of a tie", () => {
    expect(weeks[0]).toMatchObject({ day: "2026-11-04", measured: 20 });
    expect(weeks[4]).toMatchObject({ day: "2026-11-30", measured: 18 });
  });

  it("draws a week that measured only a few keywords", () => {
    expect(weeks[1]).toMatchObject({ measured: 3, values: [1, 1, 0] });
  });

  it("leaves a gap, not zeros, for a week without counts", () => {
    for (const week of weeks.slice(2, 4)) {
      expect(week.values).toBeNull();
      expect(week.day).toBeNull();
    }
    const bars = distributionBars(t, weeks, 100);
    expect(bars[2]!.text).toBe("KW 47: keine vergleichbare Messung");
    expect(bars[4]!.text).toBe(
      "KW 49, 30.11.: Platz 1–3: 3, 4–10: 5, 11–100: 4",
    );
  });

  it("stacks segments that add up to the ranking keywords", () => {
    expect(weeks[4]!.values).toEqual([3, 5, 4]);
    expect(weeks[4]!.values!.reduce((a, b) => a + b, 0)).toBe(12);
  });

  it("labels the weeks around new year", () => {
    expect(
      distributionBars(
        t,
        weeklyDistribution([day("2025-12-23", 5), day("2026-01-06", 5)]),
        100,
      ).map((bar) => bar.label),
    ).toEqual(["KW 52", "KW 1", "KW 2"]);
  });

  it("has no weeks without a trend", () => {
    expect(weeklyDistribution([])).toEqual([]);
  });
});

const boardRow = (
  domain: string,
  own: boolean,
  extra: Partial<CompetitorBoard["ranking"][number]> = {},
) => ({
  id: own ? null : domain,
  domain,
  label: null,
  own,
  rank: 1,
  visibility: 23.84,
  visibilityDelta: 1.9,
  avgPosition: 8,
  coveragePct: 50,
  overlapCount: own ? null : 3,
  rankedCount: 3,
  keywordCount: 6,
  compareSites: { compareSitesDays: 0, measuredDays: 0 },
  ...extra,
});

const boardOf = (
  domains: string[],
  dates: string[],
  extra: Partial<CompetitorBoard> = {},
): CompetitorBoard => ({
  ownDomain: "own.example",
  meta: {
    competitorCount: domains.length,
    keywordCount: 20,
    lastMeasuredAt: dates.at(-1) ?? null,
    asOf: null,
    measurementDepth: 50,
  },
  series: ["own.example", ...domains].map((domain) => ({
    domain,
    own: domain === "own.example",
    points: dates.map((date, n) => ({
      date,
      visibility: n + 1,
      avgPosition: 5,
      coverage: 100,
    })),
  })),
  ranking: [
    ...domains.map((domain) => boardRow(domain, false)),
    boardRow("own.example", true),
  ],
  matrix: { keywords: [], domains: [], cells: [], unknown: [] },
  ownOnDay: [],
  ...extra,
});

describe("visibility lines", () => {
  const window = { startDate: "2026-11-01", endDate: "2026-11-30" };
  const dates = ["2026-11-24", "2026-11-25", "2026-11-26", "2026-11-27"];

  it("draws every point of the board, for every line", () => {
    const chart = visibilityLines(boardOf(["a.example"], dates), window);

    expect(chart.weekly).toBe(false);
    expect(chart.dates).toEqual(dates);
    for (const line of chart.series) {
      expect(line.points.map((point) => point.date)).toEqual(dates);
    }
    expect(chart.rows[0]).toEqual({ date: "2026-11-27", values: [4, 4] });
  });

  it("draws the two most visible competitors, matched by domain", () => {
    const board = boardOf(
      ["third.example", "first.example", "second.example"],
      ["2026-11-24"],
    );
    board.ranking = [
      boardRow("first.example", false, { label: "Erster" }),
      boardRow("own.example", true),
      boardRow("second.example", false),
      boardRow("third.example", false),
    ];

    expect(
      visibilityLines(board, window).series.map((line) => [
        line.name,
        line.color,
      ]),
    ).toEqual([
      ["own.example", "blue"],
      ["Erster", "orange"],
      ["second.example", "grey"],
    ]);
  });

  it("works with one competitor or none", () => {
    expect(
      visibilityLines(boardOf(["a.example"], dates), window).series,
    ).toHaveLength(2);
    expect(visibilityLines(boardOf([], dates), window).series).toHaveLength(1);
  });

  it("has nothing to draw without a measurement", () => {
    const unmeasured = boardOf(["a.example"], dates, {
      meta: {
        competitorCount: 1,
        keywordCount: 20,
        lastMeasuredAt: null,
        asOf: null,
        measurementDepth: 50,
      },
    });
    for (const chart of [
      visibilityLines(unmeasured, window),
      visibilityLines(boardOf([], []), window),
      visibilityLines(null, window),
    ]) {
      expect(chart.series).toEqual([]);
      expect(chart.dates).toEqual([]);
    }
  });
});

describe("visibility of the table", () => {
  it("tells an unknown position from a day without a point", () => {
    expect(formatVisibility(null, "unbekannt")).toBe("unbekannt");
    expect(formatVisibility(undefined, "unbekannt")).toBe("—");
    expect(formatVisibility(12.34, "unbekannt")).toBe("12,3 %");
  });

  it("keeps an unknown point apart from a missing one in the rows", () => {
    const board = boardOf(["a.example"], ["2026-11-24", "2026-11-25"]);
    const rival = board.series.find((line) => !line.own)!;
    rival.points = [{ ...rival.points[0]!, visibility: null }];
    const { rows } = visibilityLines(board, {
      startDate: "2026-11-01",
      endDate: "2026-11-30",
    });
    expect(rows).toEqual([
      { date: "2026-11-25", values: [2, undefined] },
      { date: "2026-11-24", values: [1, null] },
    ]);
  });
});

const noDeltas: SerpComparisonDeltas = {
  rankingCountDelta: null,
  avgPositionDelta: null,
  visibilityScoreDelta: null,
  latestVisibilityDelta: null,
  latestAvgPositionDelta: null,
  top1Delta: null,
  top3Delta: null,
  top10Delta: null,
  pagesTop10Delta: null,
};

const latestDay: SerpLatestDayBreakdown = {
  measuredOn: "2026-11-30",
  rankBuckets: {
    top1: 4,
    top2to3: 1,
    top4to10: 5,
    top11to20: 3,
    top21to50: 2,
    top51to100: 1,
    unranked: 6,
  },
  featureCounts: {},
};

describe("SERP KPI strip", () => {
  const trend = [
    day("2026-11-10", 40, { top1: 1, top3: 3, top10: 6, pagesTop10: 3 }),
    day("2026-11-28", 20, {
      top1: 4,
      top3: 5,
      top10: 10,
      pagesTop10: 3,
      avgPosition: 14.1,
    }),
    /* Incomplete: every figure stays on the day before. */
    gap("2026-11-30", 19),
  ];
  const board = boardOf(["a.example"], ["2026-11-28"]);
  const deltas: SerpComparisonDeltas = {
    ...noDeltas,
    /* The period averages are another figure and stay out of the strip. */
    avgPositionDelta: 5,
    latestAvgPositionDelta: -2.6,
    top1Delta: 0,
    top3Delta: 3,
    top10Delta: -7,
    pagesTop10Delta: 2,
  };
  const strip = (input: Partial<Parameters<typeof serpStrip>[1]> = {}) =>
    serpStrip(t, {
      trendState: "ready",
      trend,
      latestDay,
      deltas,
      boardState: "ready",
      board,
      ...input,
    });

  it("shows keywords, visibility, position, top 3 and top 10", () => {
    expect(
      strip().map((kpi) => [
        kpi.label,
        kpi.value,
        kpi.unit,
        kpi.change,
        kpi.tone,
      ]),
    ).toEqual([
      ["Keywords", "20", undefined, null, "neutral"],
      ["Sichtbarkeit", "23,8", "%", "+1,9 Punkte", "better"],
      ["Ø Position", "14,1", undefined, "2,6 besser", "better"],
      ["Top 3", "5", undefined, "+3", "better"],
      ["Top 10", "10", undefined, "−7", "worse"],
    ]);
  });

  it("shows no older position when nothing ranks on the complete day", () => {
    const unranked = [
      trend[0]!,
      day("2026-11-28", 20, { avgPosition: null, top3: 0, top10: 0 }),
    ];
    expect(strip({ trend: unranked })[2]).toMatchObject({ value: "—" });
  });

  it("calls the visibility unknown without a complete day", () => {
    const incomplete = boardOf([], ["2026-11-28"]);
    incomplete.ranking = [
      boardRow("own.example", true, {
        visibility: null,
        visibilityDelta: null,
      }),
    ];
    const kpi = strip({ board: incomplete })[1]!;
    expect(kpi).toMatchObject({ value: "unbekannt", change: null });
    expect(kpi.note).toBeUndefined();
    expect(kpi.unit).toBeUndefined();
    expect(kpi.meter).toBeUndefined();
  });

  it("calls a higher position worse", () => {
    expect(
      strip({ deltas: { ...deltas, latestAvgPositionDelta: 1.2 } })[2],
    ).toMatchObject({ change: "1,2 schlechter", tone: "worse" });
  });

  it("keeps the values and writes no change without a comparison", () => {
    const uncompared = boardOf([], ["2026-11-28"]);
    uncompared.ranking = [
      boardRow("own.example", true, { visibilityDelta: null }),
    ];
    const kpis = strip({ deltas: noDeltas, board: uncompared });

    expect(kpis.map((kpi) => kpi.value)).toEqual([
      "20",
      "23,8",
      "14,1",
      "5",
      "10",
    ]);
    expect(kpis.map((kpi) => [kpi.change, kpi.tone])).toEqual(
      Array(5).fill([null, "neutral"]),
    );
    expect(kpis.map((kpi) => kpi.note)).toEqual(Array(5).fill(undefined));
  });

  it("draws meters for the shares and a line for the position", () => {
    const kpis = strip();
    expect(kpis.map((kpi) => kpi.meter ?? null)).toEqual([
      null,
      23.84,
      null,
      25,
      50,
    ]);
    expect(kpis[2]).toMatchObject({
      spark: expect.arrayContaining([8, 14.1]),
      sparkInverted: true,
    });
    expect(kpis.filter((kpi) => kpi.spark).map((kpi) => kpi.key)).toEqual([
      "averagePosition",
    ]);
  });

  // RANKH-137 point 1: an incomplete day shows no figure from the rest.
  it("leaves the position line empty on an incomplete day", () => {
    const kpis = strip({
      trend: [
        day("2026-11-27", 20, { avgPosition: 8 }),
        gap("2026-11-28", 19),
        day("2026-11-29", 20, { avgPosition: 9 }),
      ],
    });

    expect(kpis[2]!.spark).toEqual([8, null, 9]);
  });

  it("explains the visibility behind the info button", () => {
    expect(strip()[1]).toMatchObject({
      info: de.serp.overview.visibilityInfo,
      infoLabel: "Erklärung zu Sichtbarkeit",
    });
  });

  it("shows no visibility of zero for a period without a measurement", () => {
    const unmeasured = boardOf([], [], {
      meta: {
        competitorCount: 0,
        keywordCount: 5,
        lastMeasuredAt: null,
        asOf: null,
        measurementDepth: 50,
      },
    });
    unmeasured.ranking = [
      boardRow("own.example", true, { visibility: 0, visibilityDelta: 0 }),
    ];
    const noOwnRow = boardOf([], ["2026-11-28"], { ranking: [] });

    for (const source of [unmeasured, noOwnRow]) {
      const kpi = strip({ board: source })[1]!;
      expect(kpi).toMatchObject({
        value: "—",
        change: null,
        note: "Keine Messung.",
      });
      expect(kpi.unit).toBeUndefined();
      expect(kpi.meter).toBeUndefined();
    }
  });

  it("keeps loading, failed and no comparable day apart", () => {
    for (const [state, note] of [
      ["loading", "Lädt …"],
      ["failed", "Konnte nicht geladen werden."],
    ] as const) {
      const input = { trendState: state, boardState: state, board: null };
      for (const kpi of [
        ...strip(input),
        ...serpDayKpis(t, state, trend, deltas),
      ]) {
        expect(kpi).toMatchObject({ value: "—", change: null, note });
        expect(kpi.meter).toBeUndefined();
      }
    }
    const empty = strip({ trend: [gap("2026-11-30", 20)] });
    /* Every tracked keyword counts, as on the shared page. */
    expect(empty[0]).toMatchObject({ value: "22", change: null });
    expect(empty.slice(3).map((kpi) => [kpi.value, kpi.note])).toEqual(
      Array(2).fill(["—", "Keine Daten."]),
    );
    expect(empty[1]!.value).toBe("23,8");
  });

  it("leads the second strip with top 1 and the pages in the top 10", () => {
    const withGap = [
      day("2026-11-10", 40, { pagesTop10: 3 }),
      gap("2026-11-11", 40),
      day("2026-11-12", 40, { top1: 4, pagesTop10: 5 }),
    ];
    const rows = serpDayKpis(t, "ready", withGap, deltas);

    expect(
      rows.map((kpi) => [kpi.label, kpi.value, kpi.change, kpi.tone]),
    ).toEqual([
      ["Keywords Top 1", "4", "±0", "neutral"],
      ["Seiten in Top 10", "5", "+2", "better"],
    ]);
    expect(rows[0]!.meter).toBe(10);
    expect(rows[1]!.spark).toEqual([3, null, 5]);
    expect(
      serpDayKpis(t, "ready", withGap, noDeltas).map((kpi) => kpi.change),
    ).toEqual([null, null]);
  });

  it("picks the baseline the change was computed from", () => {
    const days = [
      day("2026-11-14", 20, { top10: 1 }),
      day("2026-11-20", 20, { top10: 2 }),
      gap("2026-11-21", 20),
      day("2026-11-22", 20, { top10: 3 }),
      day("2026-11-28", 20, { top10: 10 }),
    ];
    expect(serpWeekOverWeek(days, "top10").delta).toBe(10 - 2);
  });
});

describe("winners and losers", () => {
  const keyword = (id: string, extra: Partial<TrackedKeywordDto>) =>
    tracked({
      id,
      keyword: id,
      active: true,
      pending: false,
      change: 1,
      position: 6,
      previousPosition: 7,
      rankingUrl: "https://own.example/pfad",
      ...extra,
    });

  const { winners, losers } = serpMovers(
    t,
    [
      keyword("up8", { change: 8, position: 6, previousPosition: 14 }),
      keyword("up1", { change: 1 }),
      keyword("up5", { change: 5, previousPosition: 11, rankingUrl: null }),
      keyword("up3", { change: 3 }),
      keyword("up2", { change: 2 }),
      keyword("down4", { change: -4 }),
      keyword("down9", { change: -9 }),
      keyword("same", { change: 0 }),
      /* RANKH-148: entering and leaving a complete list of 30 are movements,
         at least 25 and 24 places to the first place past it. */
      keyword("entered", {
        change: null,
        previousPosition: null,
        movement: { kind: "entered", to: 6, depth: 30 },
      }),
      keyword("left", {
        change: null,
        position: null,
        rankingUrl: null,
        movement: { kind: "left", from: 7, depth: 30 },
      }),
      /* Without a movement nothing is listed, whatever `change` says. */
      keyword("no movement", { change: 20, movement: null }),
      keyword("pending", { change: 30, pending: true }),
      keyword("inactive", { change: -30, active: false }),
    ],
    "own.example",
  );

  /* Before RANKH-148 this test kept "entered" and "left" out: a movement
     needed two places. Now they lead their lists (RANKH-148). */
  it("takes the four largest movements on each side, leaving and entering the list included", () => {
    expect(winners.map((row) => row.id)).toEqual([
      "entered",
      "up8",
      "up5",
      "up3",
    ]);
    expect(losers.map((row) => row.id)).toEqual(["left", "down9", "down4"]);
  });

  it("writes leaving and entering with the depth and a word, no made-up number", () => {
    expect(winners[0]).toMatchObject({
      secondary: "Position 30+ → 6 · /pfad",
      chip: "neu",
      tone: "ok",
    });
    expect(losers[0]).toMatchObject({
      secondary: "Position 7 → 30+",
      chip: "herausgefallen",
      tone: "bad",
    });
  });

  it("orders by the places at least lost: 4 → 30+ before 5 → 25 before 29 → 30+", () => {
    const lists = serpMovers(
      t,
      [
        keyword("29 out", {
          change: null,
          position: null,
          movement: { kind: "left", from: 29, depth: 30 },
        }),
        keyword("5 to 25", { change: -20, position: 25, previousPosition: 5 }),
        keyword("4 out", {
          change: null,
          position: null,
          movement: { kind: "left", from: 4, depth: 30 },
        }),
      ],
      "own.example",
    );
    expect(lists.losers.map((row) => row.id)).toEqual([
      "4 out",
      "5 to 25",
      "29 out",
    ]);
  });

  it("names the days of lists that only hold keywords that left or entered (RANKH-144)", () => {
    const lists = serpMovers(
      t,
      [
        keyword("out", {
          change: null,
          position: null,
          measuredOn: "2026-12-24",
          movement: { kind: "left", from: 4, depth: 30 },
        }),
        keyword("in", {
          change: null,
          previousPosition: null,
          measuredOn: "2026-12-23",
          movement: { kind: "entered", to: 4, depth: 30 },
        }),
      ],
      "own.example",
    );
    expect(lists.losersAsOf).toEqual({ from: "2026-12-24", to: "2026-12-24" });
    expect(lists.winnersAsOf).toEqual({ from: "2026-12-23", to: "2026-12-23" });
  });

  it("names per list the days of the rows it lists (RANKH-144)", () => {
    const movers = serpMovers(
      t,
      [
        keyword("up9", { change: 9, measuredOn: "2026-12-24" }),
        keyword("up8", { change: 8, measuredOn: "2026-12-21" }),
        keyword("up7", { change: 7, measuredOn: "2026-12-24" }),
        keyword("up6", { change: 6, measuredOn: "2026-12-24" }),
        /* Past the listed rows: its day is not named. */
        keyword("up1", { change: 1, measuredOn: "2026-11-01" }),
        keyword("down", { change: -4, measuredOn: "2026-12-23" }),
      ],
      "own.example",
    );
    expect(movers.winnersAsOf).toEqual({
      from: "2026-12-21",
      to: "2026-12-24",
    });
    expect(movers.losersAsOf).toEqual({
      from: "2026-12-23",
      to: "2026-12-23",
    });
    expect(serpMovers(t, [], "own.example").winnersAsOf).toBeNull();
  });

  it("writes one date, or the span of several", () => {
    const format = (day: string) => day.split("-").reverse().join(".");
    expect(asOfLine(t, null, format)).toBe("");
    expect(asOfLine(t, { from: "2026-12-23", to: "2026-12-23" }, format)).toBe(
      "Stand 23.12.2026",
    );
    expect(asOfLine(t, { from: "2026-12-21", to: "2026-12-24" }, format)).toBe(
      "Stand 21.12.2026–24.12.2026",
    );
  });

  it("prints positions, the path if there is one, and a toned chip", () => {
    expect(winners[1]).toMatchObject({
      secondary: "Position 14 → 6 · /pfad",
      chip: "+8",
      tone: "ok",
    });
    expect(winners[2]!.secondary).toBe("Position 11 → 6");
    expect(losers[1]).toMatchObject({ chip: "−9", tone: "bad" });
  });
});

describe("winners and losers of the shared scenario (RANKH-148)", () => {
  const keywords = SCENARIO_KEYWORDS.map((entry) =>
    tracked({
      id: entry.keyword,
      keyword: entry.keyword,
      active: true,
      pending: false,
      position: entry.after,
      previousPosition: entry.before,
      change:
        entry.before !== null && entry.after !== null
          ? entry.before - entry.after
          : null,
      movement: scenarioMovement(entry),
      measuredOn: "2026-12-24",
      rankingUrl: null,
    }),
  );

  it("lists what every other reader lists", () => {
    const { winners, losers, losersAsOf } = serpMovers(
      t,
      keywords,
      "own.example",
    );
    expect(winners.map((row) => row.id)).toEqual(SCENARIO_EXPECTED.winners);
    expect(losers.map((row) => row.id)).toEqual(SCENARIO_EXPECTED.losers);
    expect(losers.map((row) => [row.secondary, row.chip])).toEqual([
      ["Position 4 → 30+", "herausgefallen"],
      ["Position 5 → 25", "−20"],
      ["Position 29 → 30+", "herausgefallen"],
    ]);
    expect(losersAsOf).toEqual({ from: "2026-12-24", to: "2026-12-24" });
  });

  it("links to keyword views that hold the same keywords", () => {
    const view = (key: string) => {
      const found = keywordView(key, 30)!;
      return keywords
        .filter(found.matches)
        .sort(found.sort!)
        .map((k) => k.id);
    };
    expect(view("losers")).toEqual(SCENARIO_EXPECTED.losers);
    expect(view("winners")).toEqual(SCENARIO_EXPECTED.winners);
  });
});

describe("keyword list views", () => {
  const keyword = (id: string, extra: Partial<TrackedKeywordDto>) =>
    tracked({
      id,
      keyword: id,
      active: true,
      pending: false,
      change: 1,
      position: 6,
      previousPosition: 7,
      ...extra,
    });
  const list = [
    keyword("p1", { position: 1 }),
    keyword("p3", { position: 3 }),
    keyword("p4", { position: 4 }),
    keyword("p10", { position: 10 }),
    keyword("p11", { position: 11 }),
    keyword("p100", { position: 100 }),
    keyword("none", { position: null, change: null }),
    keyword("down", { change: -4 }),
    keyword("downMore", { change: -9 }),
    keyword("inactiveDown", { change: -30, active: false }),
  ];
  const ids = (key: string) =>
    list.filter(keywordView(key, 100)!.matches).map((k) => k.id);

  it("splits the ranked keywords into the three steps of the chart", () => {
    expect(ids("top3")).toEqual(["p1", "p3"]);
    expect(ids("top10")).toEqual([
      "p4",
      "p10",
      "down",
      "downMore",
      "inactiveDown",
    ]);
    expect(ids("top100")).toEqual(["p11", "p100"]);
  });

  it("lists what left the top 10 since the previous measurement", () => {
    const moves = [
      keyword("slipped", { previousPosition: 10, position: 11 }),
      keyword("gone", { previousPosition: 4, position: null }),
      keyword("cut early", {
        previousPosition: 4,
        position: null,
        positionUnknown: true,
        checkedDepth: 8,
      }),
      /* RANKH-139: unknown, however deep the list was checked. */
      keyword("cut late", {
        previousPosition: 4,
        position: null,
        positionUnknown: true,
        checkedDepth: 30,
      }),
      keyword("stayed", { previousPosition: 4, position: 10 }),
      keyword("outside", { previousPosition: 11, position: 30 }),
      keyword("new", { previousPosition: null, position: 20 }),
      keyword("waiting", {
        previousPosition: 3,
        position: null,
        pending: true,
      }),
      keyword("paused", {
        previousPosition: 3,
        position: 30,
        active: false,
      }),
    ];
    expect(
      moves.filter(keywordView("leftTop10", 100)!.matches).map((k) => k.id),
    ).toEqual(["slipped", "gone"]);
  });

  it("counts winners and losers as the overview does, the largest first", () => {
    const losers = keywordView("losers", 100)!;
    expect(
      list
        .filter(losers.matches)
        .sort(losers.sort!)
        .map((k) => k.id),
    ).toEqual(["downMore", "down"]);
    expect(ids("winners")).toEqual(["p1", "p3", "p4", "p10", "p11", "p100"]);
  });

  it("knows no view for an unknown value", () => {
    expect(keywordView("bogus", 100)).toBeNull();
  });
});

describe("further figures", () => {
  const cards = [
    "tracked",
    "ranking",
    "avg",
    "pagesTop3",
    "volatility",
    "moved",
  ].map((key) => ({
    key,
    label: key,
    value: "7",
    metric: null,
    change: key === "moved" ? "3 gestiegen, 1 gefallen" : "—",
    caption: key === "avg" ? "5 von 7" : undefined,
  }));
  const deltas = { ...noDeltas, rankingCountDelta: 0 };

  it("keeps four figures with only the changes that exist", () => {
    expect(
      serpExtraKpis(t, cards, deltas).map((kpi) => [
        kpi.key,
        kpi.change,
        kpi.tone,
      ]),
    ).toEqual([
      ["ranking", "±0", "neutral"],
      ["pagesTop3", null, "neutral"],
      ["volatility", null, "neutral"],
      ["moved", "3 gestiegen, 1 gefallen", "neutral"],
    ]);
  });

  /* RANKH-147: the card counts every keyword the same; the overview's
     "Sichtbarkeit" is weighted by search volume. The card stays off the page. */
  it("never shows the unweighted visibility card", () => {
    const withVisibility = [
      ...cards,
      { key: "visibility", label: "visibility", value: "7", metric: null },
    ];
    expect(
      serpExtraKpis(t, withVisibility, deltas).map((kpi) => kpi.key),
    ).not.toContain("visibility");
  });

  it("gives the moved keywords their own as-of line (RANKH-144)", () => {
    const notes = serpExtraKpis(
      t,
      cards,
      deltas,
      [],
      { current: null, previous: null },
      "Stand 24.12.2026",
    ).map((kpi) => [kpi.key, kpi.note]);
    expect(notes).toEqual([
      ["ranking", undefined],
      ["pagesTop3", undefined],
      ["volatility", undefined],
      ["moved", "Stand 24.12.2026"],
    ]);
  });

  it("writes the volatility change in words, lower being better", () => {
    const change = (current: number | null, previous: number | null) => {
      const row = serpExtraKpis(t, cards, deltas, [], {
        current,
        previous,
      }).find((kpi) => kpi.key === "volatility")!;
      return [row.change, row.tone];
    };
    expect(change(1.2, 2.5)).toEqual(["1,3 stabiler", "better"]);
    expect(change(2.5, 1.2)).toEqual(["1,3 unruhiger", "worse"]);
    expect(change(1.51, 1.5)).toEqual(["±0", "neutral"]);
    expect(change(null, 1.5)).toEqual([null, "neutral"]);
    expect(change(1.5, null)).toEqual([null, "neutral"]);
  });

  it("explains volatility and moved keywords behind the info button", () => {
    const rows = serpExtraKpis(t, cards, deltas);
    const row = (key: string) => rows.find((kpi) => kpi.key === key)!;
    expect(row("volatility")).toMatchObject({
      info: de.serp.overview.volatilityInfo,
      infoLabel: "Erklärung zu volatility",
    });
    expect(row("moved")).toMatchObject({
      info: de.serp.overview.movedInfo,
      infoLabel: "Erklärung zu moved",
    });
    expect(row("ranking").info).toBeUndefined();
  });

  it("shows the moved keywords as the card counts them, without a line", () => {
    const rows = serpExtraKpis(
      t,
      cards.map((card) =>
        card.key === "moved" ? { ...card, value: "4" } : card,
      ),
      deltas,
      [day("2026-11-10", 10), day("2026-11-11", 10)],
    );
    const moved = rows.find((kpi) => kpi.key === "moved")!;
    expect(moved.value).toBe("4");
    expect(moved.spark).toBeUndefined();
    expect(rows.map((kpi) => kpi.key)).toEqual([
      "ranking",
      "pagesTop3",
      "volatility",
      "moved",
    ]);
  });

  it("draws ranking, pages and the rolling volatility", () => {
    const trend = [
      day("2026-11-10", 10, { rankingCount: 8, avgPosition: 9.5 }),
      gap("2026-11-11", 10),
      day("2026-11-12", 10, { rankingCount: 9, avgPosition: null }),
    ];
    const rows = serpExtraKpis(t, cards, deltas, trend);
    const row = (key: string) => rows.find((kpi) => kpi.key === key)!;
    expect(row("ranking").spark).toEqual([8, null, 9]);
    expect(row("pagesTop3").spark).toEqual([2, null, 2]);
    expect(row("pagesTop3").sparkInverted).toBe(false);
    expect(row("volatility")).toMatchObject({
      /* Three days are too short for a seven-day point. */
      spark: [null, null, null],
      sparkInverted: false,
    });
  });

  it("writes the tiles' decimals with a comma and leaves the rest", () => {
    const values = ["12", "18.8", "—", "7"];
    const rows = serpExtraKpis(
      t,
      ["ranking", "pagesTop3", "volatility", "moved"].map((key, n) => ({
        ...cards.find((card) => card.key === key)!,
        value: values[n]!,
      })),
      deltas,
    );
    expect(rows.map((row) => row.value)).toEqual(["12", "18,8", "—", "7"]);
  });

  it("invents no change and prints no dash for a missing one", () => {
    const rows = serpExtraKpis(t, cards, {
      ...deltas,
      rankingCountDelta: null,
    });
    expect(rows.map((row) => row.change)).toEqual([
      null,
      null,
      null,
      "3 gestiegen, 1 gefallen",
    ]);
  });
});

describe("rolling volatility", () => {
  const at = (date: string, avgPosition: number | null) =>
    day(date, 10, { avgPosition });

  const week = (positions: Array<number | null>) =>
    positions.map((position, n) =>
      at(`2026-11-${String(10 + n).padStart(2, "0")}`, position),
    );

  it("draws nothing before seven days of the trend lie behind a point", () => {
    expect(rollingVolatility(week([5, 9, 9, 9, 9, 9]))).toEqual(
      Array(6).fill(null),
    );
    expect(rollingVolatility(week([5, 9]))).toEqual([null, null]);
    expect(rollingVolatility([])).toEqual([]);
  });

  it("is a gap with fewer than two positions in the seven days", () => {
    expect(
      rollingVolatility(week([null, null, null, null, null, 5, 9])).at(-1),
    ).toBe(2);
    expect(
      rollingVolatility(week([null, null, null, null, null, null, 9])).at(-1),
    ).toBeNull();
  });

  it("skips days without a position and keeps the calendar axis", () => {
    const result = rollingVolatility([
      at("2026-11-10", 4),
      at("2026-11-11", null),
      at("2026-11-16", 8),
    ]);
    /* The 12th to 15th have no row at all: they are days of the axis. */
    expect(result).toEqual([null, null, null, null, null, null, 2]);
  });

  it("looks back seven days, the day itself included", () => {
    const trend = Array.from({ length: 8 }, (_, n) =>
      at(`2026-11-${String(10 + n).padStart(2, "0")}`, n === 0 ? 100 : 10),
    );
    const result = rollingVolatility(trend);
    /* On the 16th the 100 is still inside, on the 17th it has left. */
    expect(result[6]).toBeGreaterThan(30);
    expect(result[7]).toBe(0);
  });
});

describe("SERP features", () => {
  const latestDay = {
    measuredOn: "2026-11-28",
    rankBuckets: {} as never,
    featureCounts: { video: 2, ai_overview: 5, map: 0, images: 11 },
  };

  it("sorts them and takes the share from that day's measured keywords", () => {
    expect(
      serpFeatureRows(t, latestDay, [day("2026-11-28", 10)]).map((row) => [
        row.label,
        row.value,
        row.secondary,
      ]),
    ).toEqual([
      ["Bilder", "11", undefined],
      ["AI", "5", "50 %"],
      ["Video", "2", "20 %"],
    ]);
  });

  it("gives no share without a measured count", () => {
    for (const trend of [[], [day("2026-11-28", 0)]]) {
      for (const row of serpFeatureRows(t, latestDay, trend)) {
        expect(row.secondary).toBeUndefined();
      }
    }
  });
});
