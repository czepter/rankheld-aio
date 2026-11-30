import { describe, expect, it } from "vitest";

import type { CompetitorBoard } from "~~/server/services/serp/competitor-board";
import type {
  SerpTrendPoint,
  TrackedKeywordDto,
} from "~~/shared/types/serp-rankings";
import de from "../../i18n/locales/de";
import { serpWeekOverWeek } from "./overview-serp";
import {
  distributionBars,
  isoWeekNumber,
  serpBasisLine,
  serpComparedDays,
  serpExtraRows,
  serpFeatureRows,
  serpMovers,
  serpStrip,
  visibilityLines,
  weeklyDistribution,
  type Translate,
} from "./serp-section";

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
    /* Week 46 only measured part of the keywords. */
    day("2026-11-10", 17, { top3: 9 }),
    /* Week 47 has no point at all; week 48 only a day with unknowns. */
    gap("2026-11-24", 20),
    /* Week 49: exactly 90 percent is enough. */
    day("2026-11-30", 18, { rankingCount: 12, top3: 3, top10: 8 }),
  ]);

  it("covers every week from the first to the last measured one", () => {
    expect(weeks.map((week) => week.week)).toEqual([45, 46, 47, 48, 49]);
  });

  it("takes the comparable day with the most keywords, the newest of a tie", () => {
    expect(weeks[0]).toMatchObject({ day: "2026-11-04", measured: 20 });
    expect(weeks[4]).toMatchObject({ day: "2026-11-30", measured: 18 });
  });

  it("leaves a gap, not zeros, for a week without a comparable day", () => {
    for (const week of weeks.slice(1, 4)) {
      expect(week.values).toBeNull();
      expect(week.day).toBeNull();
    }
    const bars = distributionBars(t, weeks);
    expect(bars[1]!.text).toBe("KW 46: keine vergleichbare Messung");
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
  matrix: { keywords: [], domains: [], cells: [] },
  ...extra,
});

describe("visibility lines", () => {
  const window = { startDate: "2026-11-01", endDate: "2026-11-30" };
  const dates = ["2026-11-24", "2026-11-25", "2026-11-26", "2026-11-27"];
  const trend = [
    day("2026-11-24", 20),
    day("2026-11-25", 3),
    day("2026-11-26", 18),
  ];

  it("drops points of thinly or never measured days from every line", () => {
    const chart = visibilityLines(boardOf(["a.example"], dates), trend, window);

    expect(chart.weekly).toBe(false);
    expect(chart.dropped).toBe(true);
    expect(chart.dates).toEqual(["2026-11-24", "2026-11-26"]);
    for (const line of chart.series) {
      expect(line.points.map((point) => point.date)).toEqual(chart.dates);
    }
    expect(chart.rows).toEqual([
      { date: "2026-11-26", values: [3, 3] },
      { date: "2026-11-24", values: [1, 1] },
    ]);
  });

  it("keeps a weekly point if any day of its week measured enough", () => {
    const year = { startDate: "2025-12-01", endDate: "2026-11-30" };
    const chart = visibilityLines(
      boardOf([], ["2026-11-08", "2026-11-15"]),
      [day("2026-11-03", 20), day("2026-11-10", 4)],
      year,
    );

    expect(chart.weekly).toBe(true);
    expect(chart.dates).toEqual(["2026-11-08"]);
    expect(chart.dropped).toBe(true);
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
      visibilityLines(board, trend, window).series.map((line) => [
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
      visibilityLines(boardOf(["a.example"], dates), trend, window).series,
    ).toHaveLength(2);
    expect(
      visibilityLines(boardOf([], dates), trend, window).series,
    ).toHaveLength(1);
  });

  it("has nothing to draw without a measurement or a comparable point", () => {
    const unmeasured = boardOf(["a.example"], dates, {
      meta: { competitorCount: 1, keywordCount: 20, lastMeasuredAt: null },
    });
    for (const chart of [
      visibilityLines(unmeasured, trend, window),
      visibilityLines(boardOf([], dates), [], window),
      visibilityLines(null, trend, window),
    ]) {
      expect(chart.series).toEqual([]);
      expect(chart.dates).toEqual([]);
    }
  });
});

describe("SERP KPI strip", () => {
  const trend = [
    day("2026-11-10", 40, { top1: 1, top3: 3, top10: 6, pagesTop10: 3 }),
    day("2026-11-28", 20, { top1: 4, top3: 5, top10: 10, pagesTop10: 3 }),
    gap("2026-11-30", 20),
  ];
  const board = boardOf(["a.example"], ["2026-11-28"]);
  const strip = (input: Partial<Parameters<typeof serpStrip>[1]> = {}) =>
    serpStrip(t, {
      trendState: "ready",
      trend,
      boardState: "ready",
      board,
      ...input,
    });

  it("shows four counts and the board's visibility", () => {
    expect(
      strip().map((kpi) => [kpi.label, kpi.value, kpi.unit, kpi.change]),
    ).toEqual([
      ["Keywords Top 1", "4", undefined, "+3"],
      ["Keywords Top 3", "5", undefined, "+2"],
      ["Keywords Top 10", "10", undefined, "+4"],
      ["Seiten in Top 10", "3", undefined, "±0"],
      ["Sichtbarkeit", "23,8", "%", "+1,9"],
    ]);
    expect(strip()[4]).toMatchObject({
      note: "Punkte zum Vergleichszeitraum",
      tone: "better",
      meter: 23.84,
    });
  });

  it("divides the meters by the keywords measured that same day", () => {
    expect(strip().map((kpi) => kpi.meter ?? null)).toEqual([
      20,
      25,
      50,
      null,
      23.84,
    ]);
  });

  it("gives visibility no change without a comparison", () => {
    const uncompared = boardOf([], ["2026-11-28"]);
    uncompared.ranking = [
      boardRow("own.example", true, { visibilityDelta: null }),
    ];
    const kpi = strip({ board: uncompared })[4]!;
    expect(kpi.change).toBeNull();
    expect(kpi.note).toBeUndefined();
    expect(kpi.value).toBe("23,8");
  });

  it("shows no visibility of zero for a period without a measurement", () => {
    const unmeasured = boardOf([], [], {
      meta: { competitorCount: 0, keywordCount: 5, lastMeasuredAt: null },
    });
    unmeasured.ranking = [
      boardRow("own.example", true, { visibility: 0, visibilityDelta: 0 }),
    ];
    const noOwnRow = boardOf([], ["2026-11-28"], { ranking: [] });

    for (const source of [unmeasured, noOwnRow]) {
      const kpi = strip({ board: source })[4]!;
      expect(kpi).toMatchObject({
        value: "—",
        change: null,
        note: "Keine Messung im Zeitraum.",
      });
      expect(kpi.unit).toBeUndefined();
      expect(kpi.meter).toBeUndefined();
    }
  });

  it("keeps loading, failed and no comparable day apart", () => {
    for (const [state, note] of [
      ["loading", "Wird geladen …"],
      ["failed", "Konnte nicht geladen werden."],
    ] as const) {
      for (const kpi of strip({
        trendState: state,
        trend: [],
        boardState: state,
        board: null,
      })) {
        expect(kpi).toMatchObject({ value: "—", change: null, note });
        expect(kpi.meter).toBeUndefined();
      }
    }
    const empty = strip({ trend: [gap("2026-11-30", 20)] });
    expect(empty.slice(0, 4).map((kpi) => kpi.note)).toEqual(
      Array(4).fill("Kein vergleichbarer Messtag im Zeitraum."),
    );
    expect(empty[4]!.value).toBe("23,8");
  });

  it("names the baseline day, however old it is", () => {
    expect(serpComparedDays(trend)).toEqual({
      asOf: "2026-11-28",
      keywords: 20,
      baseline: "2026-11-10",
    });
    expect(serpBasisLine(t, "ready", trend)).toBe(
      "20 Keywords gemessen am 28.11., Veränderung gegenüber 10.11.",
    );
    expect(serpBasisLine(t, "ready", [day("2026-11-28", 1)])).toBe(
      "1 Keyword gemessen am 28.11.",
    );
    expect(serpBasisLine(t, "ready", [])).toBeNull();
    expect(serpBasisLine(t, "failed", trend)).toBeNull();
    expect(serpBasisLine(t, "loading", trend)).toBeNull();
  });

  it("picks the baseline the change was computed from", () => {
    const days = [
      day("2026-11-14", 20, { top10: 1 }),
      day("2026-11-20", 20, { top10: 2 }),
      gap("2026-11-21", 20),
      day("2026-11-22", 20, { top10: 3 }),
      day("2026-11-28", 20, { top10: 10 }),
    ];
    const compared = serpComparedDays(days)!;
    expect(compared.baseline).toBe("2026-11-20");
    expect(serpWeekOverWeek(days, "top10").delta).toBe(10 - 2);
  });
});

describe("winners and losers", () => {
  const keyword = (id: string, extra: Partial<TrackedKeywordDto>) =>
    ({
      id,
      keyword: id,
      active: true,
      pending: false,
      change: 1,
      position: 6,
      previousPosition: 7,
      rankingUrl: "https://own.example/pfad",
      ...extra,
    }) as TrackedKeywordDto;

  const { winners, losers } = serpMovers(
    t,
    [
      keyword("up8", { change: 8, position: 6, previousPosition: 14 }),
      keyword("up1", { change: 1 }),
      keyword("up5", { change: 5, rankingUrl: null }),
      keyword("up3", { change: 3 }),
      keyword("up2", { change: 2 }),
      keyword("down4", { change: -4 }),
      keyword("down9", { change: -9 }),
      keyword("same", { change: 0 }),
      keyword("entered", { change: null, previousPosition: null }),
      keyword("left", { change: null, position: null }),
      keyword("no before", { change: 20, previousPosition: null }),
      keyword("pending", { change: 30, pending: true }),
      keyword("inactive", { change: -30, active: false }),
    ],
    "own.example",
  );

  it("takes the four largest real movements on each side", () => {
    expect(winners.map((row) => row.id)).toEqual(["up8", "up5", "up3", "up2"]);
    expect(losers.map((row) => row.id)).toEqual(["down9", "down4"]);
  });

  it("prints positions, the path if there is one, and a toned chip", () => {
    expect(winners[0]).toMatchObject({
      secondary: "Position 14 → 6 · /pfad",
      chip: "+8",
      tone: "ok",
    });
    expect(winners[1]!.secondary).toBe("Position 7 → 6");
    expect(losers[0]).toMatchObject({ chip: "−9", tone: "bad" });
  });
});

describe("further figures", () => {
  const cards = ["tracked", "ranking", "avg", "pagesTop3", "volatility"].map(
    (key) => ({
      key,
      label: key,
      value: "7",
      metric: null,
      change: "—",
      caption: key === "avg" ? "5 von 7" : undefined,
    }),
  );
  const deltas = {
    rankingCountDelta: 0,
    avgPositionDelta: -0.84,
    visibilityScoreDelta: null,
    latestVisibilityDelta: null,
  };

  it("keeps four figures with only the changes that exist", () => {
    expect(
      serpExtraRows(t, cards, deltas).map((row) => [row.key, row.secondary]),
    ).toEqual([
      ["ranking", "±0 zum Vergleichszeitraum"],
      ["avg", "0,8 besser zum Vergleichszeitraum · 5 von 7"],
      ["pagesTop3", undefined],
      ["volatility", undefined],
    ]);
  });

  it("writes the tiles' decimals with a comma and leaves the rest", () => {
    const values = ["12", "18.8", "—", "7"];
    const rows = serpExtraRows(
      t,
      cards.slice(1).map((card, n) => ({ ...card, value: values[n]! })),
      deltas,
    );
    expect(rows.map((row) => row.value)).toEqual(["12", "18,8", "—", "7"]);
  });

  it("invents no change and prints no dash for a missing one", () => {
    const rows = serpExtraRows(t, cards, {
      ...deltas,
      rankingCountDelta: null,
      avgPositionDelta: null,
    });
    expect(rows.map((row) => row.secondary)).toEqual([
      undefined,
      "5 von 7",
      undefined,
      undefined,
    ]);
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
      ["AI", "5", "50 % der 10 gemessenen Keywords"],
      ["Video", "2", "20 % der 10 gemessenen Keywords"],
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
