/* eslint-disable import/first -- Vitest hoisted mocks must be declared before importing the module under test. */
import { beforeEach, describe, expect, it, vi } from "vitest";

// RANKH-138: a day with an unknown position is a gap in every view, and tiles,
// distribution and changes speak for the last complete day.

type Day = {
  serpKeywordId: number;
  date: string;
  items: { rank: number; domain: string; url: string; title: string }[];
  features: string[];
  featureItems: unknown[];
  resultCount: number;
  seResultsCount: number | null;
  /** A measurement without a stored result. */
  failed?: boolean;
};

const data = vi.hoisted(() => ({
  days: [] as unknown[],
  /** Fetch frequency per unit; daily without one. */
  frequency: {} as Record<number, string>,
}));

const measured = (from: string, to = "9999-12-31") =>
  (data.days as Day[])
    .filter((day) => day.date >= from && day.date <= to)
    .sort((a, b) => a.date.localeCompare(b.date));
const between = (from: string, to?: string) =>
  measured(from, to).filter((day) => !day.failed);
const stored = async (rows: Day[], domain: string) =>
  (await import("#server/test/own-position-rows")).withStoredOwn(rows, domain);
const unitDates = (units: { serpKeywordId: number; date: string }[]) =>
  (data.days as Day[]).filter((day) =>
    units.some(
      (unit) =>
        unit.serpKeywordId === day.serpKeywordId && unit.date === day.date,
    ),
  );

vi.mock("#server/db", () => ({ db: {} }));
vi.mock("#server/services/serp/depth", () => ({
  serpDepthOfProject: async () => 50,
}));
vi.mock("#server/repositories/serp-measurement.repo", () => ({
  listByUnitsInRange: async (_ids: number[], from: string, to: string) =>
    measured(from, to).map((day) => ({
      serpKeywordId: day.serpKeywordId,
      date: day.date,
      status: day.failed ? "failed" : "ok",
      depthRequested: 50,
      depthFetched: day.failed ? 0 : 50,
    })),
}));
vi.mock("#server/repositories/serp-own-position.repo", () => ({
  listRange: async (_ids: number[], domain: string, from: string, to: string) =>
    stored(between(from, to), domain),
  listRangeWithFeatures: async (
    ids: number[],
    domain: string,
    from: string,
    to: string,
  ) =>
    stored(
      between(from, to).filter((day) => ids.includes(day.serpKeywordId)),
      domain,
    ),
  listLatestDay: async (
    _ids: number[],
    domain: string,
    from: string,
    to: string,
  ) => {
    const measuredOn = between(from, to).at(-1)?.date ?? null;
    return {
      measuredOn,
      rows: measuredOn
        ? await stored(between(measuredOn, measuredOn), domain)
        : [],
    };
  },
}));
vi.mock("#server/repositories/serp-ranking.repo", () => ({
  recentRankingsLowerBound: () => "2026-09-01",
  listDateItemsAndFeatureItemsBySerpKeywordIdsInRange: async (
    _ids: number[],
    from: string,
    to: string,
  ) => between(from, to),
  listDateItemsBySerpKeywordIdsInRange: async (
    _ids: number[],
    from: string,
    to: string,
  ) => between(from, to),
  listItemsByUnitDates: async (
    units: { serpKeywordId: number; date: string }[],
  ) => unitDates(units),
  listBySerpKeywordIds: async () => between("").reverse(),
}));
vi.mock("#server/repositories/tracked-keyword.repo", () => {
  const rows = () =>
    [1, 2].map((id) => ({
      cuid: `kw${id}`,
      keyword: `kw ${id}`,
      serpKeywordId: id,
      active: true,
    }));
  return {
    listByProject: async () => rows(),
    listActiveSerpKeywordIdsByProject: async () => rows(),
  };
});
vi.mock("#server/repositories/serp-keyword.repo", () => {
  const units = () =>
    [1, 2].map((id) => ({
      id,
      keyword: `kw ${id}`,
      normalizedKeyword: `kw ${id}`,
      locationCode: 2276,
      languageCode: "de",
      fetchFrequency: data.frequency[id] ?? "high",
    }));
  return {
    findByIds: async () => units(),
    findVolumesByNormalizedKeywords: async () => [],
  };
});
vi.mock("#server/repositories/serp-keyword-frequency-change.repo", () => ({
  listSince: async () => [],
}));
vi.mock("#server/repositories/tracked-competitor.repo", () => ({
  listByProject: async () => [{ cuid: "c", domain: "rival.de", label: null }],
}));

import { loadSummaryWeeks } from "#server/services/notifications/ranking-summary";
import { summarizeWeek } from "#server/services/notifications/summary-rules";
import {
  buildCompetitorBoard,
  getVisibilityFigures,
} from "../competitor-board";
import { buildCompetitorDetail } from "../competitor-detail";
import { listCompetitorsWithSummary } from "../competitors";
import {
  getProjectSerpComparison,
  getProjectSerpLatestDayBreakdown,
  getProjectSerpTrend,
  getProjectSerpTrendWithGaps,
  getProjectSerpWindowSummary,
} from "../trend";

const OWN = "own.de";
const ROOT = "https://own.de/";
const BEFORE = "2026-12-23";
const INCOMPLETE = "2026-12-24";
const FILTERS = {
  startDate: "2026-12-20",
  endDate: INCOMPLETE,
  compare: "previous" as const,
};

/** A list of `length` results with the own page and the rival where given. */
function day(
  serpKeywordId: number,
  date: string,
  {
    own,
    rival,
    length = 50,
  }: { own?: number; rival?: number; length?: number },
): Day {
  const items = Array.from({ length }, (_, i) => {
    const domain =
      i + 1 === own ? OWN : i + 1 === rival ? "rival.de" : `o${i}.com`;
    return { rank: i + 1, domain, url: `https://${domain}/`, title: domain };
  });
  return {
    serpKeywordId,
    date,
    items,
    features: [],
    featureItems: [],
    resultCount: length,
    seResultsCount: null,
  };
}

const complete = () => [
  day(1, BEFORE, { own: 5, rival: 3 }),
  day(2, BEFORE, { own: 8 }),
];
/* Both lists end at 20, before Platz 30 (RANKH-169); keyword 2 has neither
   domain: both unknown there. */
const incomplete = () => [
  day(1, INCOMPLETE, { own: 1, rival: 2, length: 20 }),
  day(2, INCOMPLETE, { length: 20 }),
];

beforeEach(() => {
  data.days = [...complete(), ...incomplete()];
  data.frequency = {};
});

/** What the views show when the incomplete day does not exist at all. */
async function withoutIncompleteDay<T>(read: () => Promise<T>): Promise<T> {
  const all = data.days;
  data.days = complete();
  const result = await read();
  data.days = all;
  return result;
}

const board = () => buildCompetitorBoard(1, ROOT, FILTERS);
const detail = async () =>
  (await buildCompetitorDetail(1, ROOT, "c", FILTERS))!;
const ownRow = async () => (await board()).ranking.find((row) => row.own)!;

describe("daily trend", () => {
  it("gaps every figure of the incomplete day, the position too", async () => {
    const trend = await getProjectSerpTrend(1, OWN, BEFORE, INCOMPLETE);
    expect(trend.at(-1)).toMatchObject({
      visibilityScore: null,
      avgPosition: null,
      top10: null,
    });
  });
});

describe("rank distribution", () => {
  it("shows the last complete day and counts every keyword", async () => {
    const latest = await getProjectSerpLatestDayBreakdown(
      1,
      OWN,
      BEFORE,
      INCOMPLETE,
    );
    expect(latest.measuredOn).toBe(BEFORE);
    expect(latest.rankBuckets.top4to10).toBe(2);
  });

  it("has no day and no counts without a complete one", async () => {
    data.days = incomplete();
    const latest = await getProjectSerpLatestDayBreakdown(
      1,
      OWN,
      BEFORE,
      INCOMPLETE,
    );
    expect(latest.measuredOn).toBeNull();
    expect(Object.values(latest.rankBuckets).every((n) => n === 0)).toBe(true);
  });
});

describe("competitor board", () => {
  it("keeps the own visibility of the last complete day", async () => {
    const expected = await withoutIncompleteDay(ownRow);
    expect(await ownRow()).toMatchObject({
      visibility: expected.visibility,
      avgPosition: expected.avgPosition,
      coveragePct: expected.coveragePct,
    });
    expect((await board()).meta.asOf).toBe(BEFORE);
  });

  it("draws the incomplete day as a gap for each domain", async () => {
    for (const series of (await board()).series) {
      expect(series.points.at(-1)).toEqual({
        date: INCOMPLETE,
        visibility: null,
        avgPosition: null,
        coverage: null,
      });
    }
  });

  it("shows a competitor unknown on the day as unknown, not 0", async () => {
    data.days = [
      day(1, BEFORE, { own: 5 }),
      /* Own page found, so the day is complete; the rival is unknown. */
      day(2, BEFORE, { own: 8, length: 20 }),
    ];
    const rows = (await board()).ranking;
    expect(rows.find((row) => !row.own)).toMatchObject({
      visibility: null,
      coveragePct: null,
      avgPosition: null,
      visibilityDelta: null,
    });
    expect(rows.find((row) => row.own)!.visibility).not.toBeNull();
    expect((await detail()).duel.visibility.rival).toBeNull();
    const figures = await getVisibilityFigures(1, ROOT, BEFORE, BEFORE);
    const shares = await figures.sharesOn(BEFORE);
    expect(shares.find((row) => !row.own)!.visibility).toBeNull();
  });

  it("has no number without a complete day", async () => {
    data.days = incomplete();
    expect((await board()).meta.asOf).toBeNull();
    expect(await ownRow()).toMatchObject({
      visibility: null,
      coveragePct: null,
    });
    expect((await detail()).duel.visibility).toMatchObject({
      own: null,
      rival: null,
    });
  });
});

describe("competitor detail", () => {
  it("shows the duel of the last complete day", async () => {
    const expected = (await withoutIncompleteDay(detail)).duel;
    const found = await detail();
    expect(found.duel).toEqual(expected);
    expect(found.asOf).toBe(BEFORE);
    expect(found.series.at(-1)).toMatchObject({
      date: INCOMPLETE,
      own: { visibility: null },
      rival: { visibility: null },
    });
  });
});

describe("visibility figures of the shared page", () => {
  it("gaps the history and keeps the last complete day", async () => {
    const figures = () => getVisibilityFigures(1, ROOT, BEFORE, INCOMPLETE);
    const expected = await withoutIncompleteDay(async () => {
      const found = await figures();
      return found.sharesOn(BEFORE);
    });
    const found = await figures();
    expect(found.ownByDay.get(INCOMPLETE)).toBeNull();
    expect(await found.sharesOn(BEFORE)).toEqual(expected);
  });
});

describe("competitor summary", () => {
  it("has no visibility while one keyword is unknown", async () => {
    const [rival] = await listCompetitorsWithSummary(1);
    expect(rival).toMatchObject({ visibilityScore: null, coveragePct: null });
  });
});

describe("weekly summary", () => {
  const WEEK = { startDate: "2026-12-21", endDate: "2026-12-27" };
  const PRIOR = { startDate: "2026-12-14", endDate: "2026-12-20" };

  it("compares complete days only", async () => {
    const comparison = () =>
      getProjectSerpComparison(1, OWN, { ...WEEK, compare: "previous" });
    const expected = await withoutIncompleteDay(comparison);
    const found = await comparison();
    expect(found.summary.visibilityScore).toBe(
      expected.summary.visibilityScore,
    );
    expect(found.summary.avgPosition).toBe(expected.summary.avgPosition);

    const weeks = await loadSummaryWeeks(1, OWN, WEEK, PRIOR);
    expect(weeks.currentDay).toBe(BEFORE);
    expect(weeks.rows.map((row) => row.position)).toEqual([5, 8]);
  });

  it("leaves an incomplete day of the week before out of values and change", async () => {
    const PRIOR_BEFORE = "2026-12-18";
    const PRIOR_INCOMPLETE = "2026-12-19";
    const completeWeeks = () => [
      day(1, PRIOR_BEFORE, { own: 7 }),
      day(2, PRIOR_BEFORE, { own: 12 }),
      ...complete(),
    ];
    /* Newer than the complete day of its week, so it would win if counted. */
    const priorDay = (length: number) => [
      day(1, PRIOR_INCOMPLETE, { own: 1, length }),
      day(2, PRIOR_INCOMPLETE, { length }),
    ];
    const read = async () => ({
      comparison: await getProjectSerpComparison(1, OWN, {
        ...WEEK,
        compare: "previous",
      }),
      weeks: await loadSummaryWeeks(1, OWN, WEEK, PRIOR),
    });

    data.days = completeWeeks();
    const expected = await read();
    data.days = [...completeWeeks(), ...priorDay(20)];
    const found = await read();

    expect(found.weeks).toEqual(expected.weeks);
    expect(found.weeks.previousDay).toBe(PRIOR_BEFORE);
    expect(found.weeks.currentDay).toBe(BEFORE);
    expect(
      found.weeks.rows.map((row) => [
        row.previousPosition,
        row.position,
        row.change,
      ]),
    ).toEqual([
      [7, 5, 2],
      [12, 8, 4],
    ]);

    expect(found.comparison.summary).toEqual(expected.comparison.summary);
    expect(found.comparison.comparisonSummary).toEqual(
      expected.comparison.comparisonSummary,
    );
    expect(found.comparison.deltas).toEqual(expected.comparison.deltas);
    expect(found.comparison.comparisonSummary.avgPosition).toBe(9.5);
    expect(found.comparison.deltas).toMatchObject({
      avgPositionDelta: -3,
      latestAvgPositionDelta: -3,
      top10Delta: 1,
    });
    expect(found.comparison.deltas.visibilityScoreDelta).toBeGreaterThan(0);
    expect(found.comparison.deltas.latestVisibilityDelta).toBeGreaterThan(0);

    /* Control: the same day, fully measured, does move the comparison. */
    data.days = [...completeWeeks(), ...priorDay(50)];
    const counted = await read();
    expect(counted.weeks.previousDay).toBe(PRIOR_INCOMPLETE);
    expect(counted.comparison.deltas).not.toEqual(expected.comparison.deltas);
  });

  it("has no numbers without a complete day", async () => {
    data.days = incomplete();
    const found = await getProjectSerpComparison(1, OWN, {
      ...WEEK,
      compare: "previous",
    });
    expect(found.summary.visibilityScore).toBeNull();

    const weeks = await loadSummaryWeeks(1, OWN, WEEK, PRIOR);
    expect(weeks.currentDay).toBeNull();
    expect(
      summarizeWeek(weeks.rows, { current: false, previous: false }),
    ).toMatchObject({ top10: null, top10Delta: null, quiet: false });
  });
});

// A monthly keyword measured before the comparison window still stands in it.
describe("comparison window", () => {
  beforeEach(() => {
    data.frequency = { 2: "low" };
    data.days = [
      day(2, "2026-12-01", { own: 8, rival: 20 }),
      day(1, "2026-12-17", { own: 5, rival: 3 }),
      day(1, BEFORE, { own: 5, rival: 3 }),
      day(2, "2026-12-22", { own: 8, rival: 20 }),
    ];
  });

  it("reports no change on the board when nothing moved", async () => {
    for (const row of (await board()).ranking) {
      expect(row.visibilityDelta).toBe(0);
    }
  });

  it("reports no change in the duel when nothing moved", async () => {
    expect((await detail()).duel.visibility).toMatchObject({
      ownDeltaVsComparison: 0,
      rivalDeltaVsComparison: 0,
    });
  });

  it("counts it in the figures of the period before", async () => {
    const before = await getVisibilityFigures(
      1,
      ROOT,
      "2026-12-15",
      "2026-12-19",
    );
    const now = await getVisibilityFigures(1, ROOT, "2026-12-20", BEFORE);
    expect(await before.sharesOn("2026-12-17")).toEqual(
      await now.sharesOn(BEFORE),
    );
  });
});

describe("weekly summary of a monthly keyword", () => {
  const WEEK = { startDate: "2026-12-21", endDate: "2026-12-27" };
  const PRIOR = { startDate: "2026-12-14", endDate: "2026-12-20" };

  it("reports no movement against a carried position", async () => {
    data.frequency = { 2: "low" };
    data.days = [
      day(2, "2026-11-24", { own: 5 }),
      day(1, "2026-12-17", { own: 5 }),
      day(1, BEFORE, { own: 5 }),
      day(2, BEFORE, { own: 15 }),
    ];
    const weeks = await loadSummaryWeeks(1, OWN, WEEK, PRIOR);
    expect(weeks.rows[1]).toMatchObject({
      position: 15,
      previousPosition: 5,
      measuredCurrent: true,
      measuredPrevious: false,
      change: null,
    });
    expect(summarizeWeek(weeks.rows)).toMatchObject({
      losers: [],
      leftTop10: 0,
      top10Delta: 0,
      top10: 1,
    });
  });

  it("stands at the carried position in a week without a measurement", async () => {
    data.frequency = { 2: "low" };
    data.days = [
      day(2, "2026-12-01", { own: 7 }),
      day(1, "2026-12-17", { own: 5 }),
      day(1, BEFORE, { own: 5 }),
    ];
    const weeks = await loadSummaryWeeks(1, OWN, WEEK, PRIOR);
    expect(weeks.rows[1]).toMatchObject({
      measuredCurrent: false,
      measuredPrevious: false,
    });
    expect(summarizeWeek(weeks.rows)).toMatchObject({
      top10: 2,
      winners: [],
      losers: [],
    });
  });
});

/*
 * Keyword 1 is daily and names the days; keyword 2 is weekly or monthly. The
 * newest measurement before a day decides that day, known or not.
 */
const date = (n: number) =>
  new Date(Date.UTC(2026, 9, 1 + n)).toISOString().slice(0, 10);
const daily = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) =>
    day(1, date(from + i), { own: 5, rival: 3 }),
  );
const failed = (serpKeywordId: number, on: string): Day => ({
  ...day(serpKeywordId, on, { length: 0 }),
  failed: true,
});

const window = (from: number, to: number) => ({
  startDate: date(from),
  endDate: date(to),
  compare: "previous" as const,
});

/** The days of each view on which a domain's figure is a gap. */
async function gaps(from: number, to: number) {
  const trend = await getProjectSerpTrend(1, OWN, date(from), date(to));
  const filters = window(from, to);
  const found = await buildCompetitorBoard(1, ROOT, filters);
  const duel = (await buildCompetitorDetail(1, ROOT, "c", filters))!;
  const figures = await getVisibilityFigures(1, ROOT, date(from), date(to));
  const of = <T extends { date: string }>(
    points: T[],
    value: (point: T) => unknown,
  ) => points.filter((p) => value(p) === null).map((p) => p.date);
  const series = (own: boolean) =>
    found.series.find((line) => line.own === own)!.points;
  return {
    trend: of(trend, (p) => p.visibilityScore),
    board: of(series(true), (p) => p.visibility),
    boardRival: of(series(false), (p) => p.visibility),
    duel: of(duel.series, (p) => p.own.visibility),
    duelRival: of(duel.series, (p) => p.rival.visibility),
    share: [...figures.ownByDay]
      .filter(([, value]) => value === null)
      .map(([on]) => on),
  };
}

/** What tiles and distribution show for a window ending on day `to`. */
async function standing(from: number, to: number) {
  const found = await buildCompetitorBoard(1, ROOT, window(from, to));
  const latest = await getProjectSerpLatestDayBreakdown(
    1,
    OWN,
    date(from),
    date(to),
  );
  return {
    day: latest.measuredOn,
    buckets: latest.rankBuckets,
    boardDay: found.meta.asOf,
    visibility: found.ranking.find((row) => row.own)!.visibility,
  };
}

const span = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => date(from + i));

describe.each([
  ["a short list", (on: string) => day(2, on, { length: 20 })],
  ["a failed measurement", (on: string) => failed(2, on)],
])("a weekly keyword after %s", (_, unknown) => {
  beforeEach(() => {
    data.frequency = { 2: "medium" };
    data.days = [
      ...daily(0, 16),
      day(2, date(0), { own: 8, rival: 20 }),
      unknown(date(7)),
      day(2, date(14), { own: 9, rival: 20 }),
    ];
  });

  it("is a gap until the next known result, in every view", async () => {
    const found = await gaps(0, 16);
    for (const view of ["trend", "board", "duel", "share"] as const) {
      expect(found[view], view).toEqual(span(7, 13));
    }
    expect(found.boardRival).toEqual(span(7, 13));
    expect(found.duelRival).toEqual(span(7, 13));
  });

  it("keeps tiles and distribution on the day before", async () => {
    const before = await standing(0, 6);
    for (const end of [8, 9, 13]) {
      expect(await standing(0, end)).toEqual(before);
    }
    expect(before.day).toBe(date(6));
    expect(before.buckets.top4to10).toBe(2);
    expect((await standing(0, 14)).day).toBe(date(14));
  });

  it("counts no such day in the window's figures", async () => {
    const summary = (to: number) =>
      getProjectSerpWindowSummary(1, OWN, date(0), date(to));
    expect((await summary(13)).visibilityScore).toBe(
      (await summary(6)).visibilityScore,
    );
  });
});

describe("a monthly keyword after a short list", () => {
  beforeEach(() => {
    data.frequency = { 2: "low" };
    data.days = [
      ...daily(0, 45),
      day(2, date(0), { own: 8 }),
      day(2, date(10), { length: 20 }),
      day(2, date(40), { own: 8 }),
    ];
  });

  it("stays unknown until the next known result", async () => {
    const found = await gaps(0, 45);
    for (const view of ["trend", "board", "duel", "share"] as const) {
      expect(found[view], view).toEqual(span(10, 39));
    }
  });

  it("is unknown across the start of the period too", async () => {
    /* Period from day 20, compared with the 20 days before. */
    const found = await buildCompetitorBoard(1, ROOT, window(20, 39));
    expect(found.meta.asOf).toBeNull();
    expect(found.ranking.find((row) => row.own)!.visibility).toBeNull();

    const later = await buildCompetitorBoard(1, ROOT, window(40, 45));
    const own = later.ranking.find((row) => row.own)!;
    expect(own.visibility).not.toBeNull();
    /* The newest complete day of the period before is none: days 34-39. */
    expect(own.visibilityDelta).toBeNull();
    expect((await gaps(20, 39)).trend).toEqual(span(20, 39));
  });
});

describe("a competitor unknown where the own page is known", () => {
  it("gaps the competitor alone, also on carried days", async () => {
    data.frequency = { 2: "medium" };
    data.days = [
      ...daily(0, 9),
      day(2, date(0), { own: 8, rival: 20 }),
      day(2, date(7), { own: 8, length: 20 }),
    ];
    const found = await gaps(0, 9);
    for (const view of ["trend", "board", "duel", "share"] as const) {
      expect(found[view], view).toEqual([]);
    }
    expect(found.boardRival).toEqual(span(7, 9));
    expect(found.duelRival).toEqual(span(7, 9));
    const figures = await getVisibilityFigures(1, ROOT, date(0), date(9));
    const rival = (await figures.sharesOn(date(9))).find((row) => !row.own);
    expect(rival!.visibility).toBeNull();
  });

  it("is unknown in the shares of a day after its failed measurement", async () => {
    data.frequency = { 2: "medium" };
    data.days = [
      ...daily(0, 9),
      day(2, date(0), { own: 8, rival: 20 }),
      failed(2, date(7)),
    ];
    const figures = await getVisibilityFigures(1, ROOT, date(0), date(9));
    for (const share of await figures.sharesOn(date(9))) {
      expect(share.visibility).toBeNull();
    }
  });
});

describe("a weekly keyword with a known position", () => {
  it("is carried as before", async () => {
    data.frequency = { 2: "medium" };
    data.days = [...daily(0, 9), day(2, date(0), { own: 8, rival: 20 })];
    for (const view of Object.values(await gaps(0, 9))) {
      expect(view).toEqual([]);
    }
    const trend = await getProjectSerpTrend(1, OWN, date(0), date(9));
    expect(trend.map((point) => point.top10)).toEqual([
      2, 2, 2, 2, 2, 2, 2, 2, 2, 1,
    ]);
  });
});

// RANKH-169: a list that ended without a hole at 30 counts as measured to 30.
describe("a list that ended at 30 of 50", () => {
  const thirty = (serpKeywordId: number, on: string, own?: number) =>
    day(serpKeywordId, on, { own, length: 30 });

  it("gives the day figures although both domains are missing from it", async () => {
    data.days = [...complete(), thirty(1, INCOMPLETE), thirty(2, INCOMPLETE)];

    const trend = await getProjectSerpTrend(1, OWN, BEFORE, INCOMPLETE);
    expect(trend.at(-1)).toMatchObject({
      date: INCOMPLETE,
      rankingCount: 0,
      top10: 0,
      visibilityScore: 0,
      unknownCount: 0,
      measuredDepth: 30,
    });

    const found = await board();
    expect(found.meta.asOf).toBe(INCOMPLETE);
    for (const series of found.series) {
      expect(series.points.at(-1)!.visibility, series.domain).toBe(0);
    }
    const duel = (await detail()).series.at(-1)!;
    expect(duel.own.visibility).toBe(0);
    expect(duel.rival.visibility).toBe(0);
    expect(found.matrix.checkedDepth).toEqual([30, 30]);
    expect(found.matrix.unknown.flat().every((cell) => !cell)).toBe(true);
  });

  it("closes the week of the weekly mail on it, not found at depth 30", async () => {
    data.days = [...complete(), thirty(1, INCOMPLETE), thirty(2, INCOMPLETE)];
    const weeks = await loadSummaryWeeks(
      1,
      OWN,
      { startDate: "2026-12-21", endDate: "2026-12-27" },
      { startDate: "2026-12-14", endDate: "2026-12-20" },
    );
    expect(weeks.currentDay).toBe(INCOMPLETE);
    expect(weeks.rows).toMatchObject([
      { position: null, measuredCurrent: true, depth: 30 },
      { position: null, measuredCurrent: true, depth: 30 },
    ]);
  });

  it("leaves the day a gap, with the failure as its reason, when another keyword failed", async () => {
    data.days = [...complete(), thirty(1, INCOMPLETE), failed(2, INCOMPLETE)];
    const { trend, gaps: gapDays } = await getProjectSerpTrendWithGaps(
      1,
      OWN,
      BEFORE,
      INCOMPLETE,
    );
    expect(trend.at(-1)).toMatchObject({
      visibilityScore: null,
      unknownCount: 1,
    });
    /* One reason, the failed keyword's: its measurement has no task here,
       so it reads as one that never arrived. The list of 30 is none. */
    expect(gapDays).toEqual([
      {
        date: INCOMPLETE,
        reasons: [expect.objectContaining({ kind: "missed", count: 1 })],
      },
    ]);
  });

  describe.each([
    ["weekly", "medium", 7, 14],
    ["monthly", "low", 10, 40],
  ] as const)("a %s keyword carried from it", (_, frequency, at, next) => {
    beforeEach(() => {
      data.frequency = { 2: frequency };
      data.days = [
        ...daily(0, next + 2),
        day(2, date(0), { own: 8, rival: 20 }),
        thirty(2, date(at)),
        day(2, date(next), { own: 9, rival: 20 }),
      ];
    });

    it("is no gap in any view", async () => {
      for (const [view, days] of Object.entries(await gaps(0, next + 2))) {
        expect(days, view).toEqual([]);
      }
    });

    it("counts as not found until the next result", async () => {
      const trend = await getProjectSerpTrend(1, OWN, date(0), date(next));
      expect(trend.find((point) => point.date === date(at))!.top10).toBe(1);
      expect(trend.at(-1)!.top10).toBe(2);
    });
  });
});
