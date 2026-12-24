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
};

const data = vi.hoisted(() => ({
  days: [] as unknown[],
  /** Fetch frequency per unit; daily without one. */
  frequency: {} as Record<number, string>,
}));

const between = (from: string, to = "9999-12-31") =>
  (data.days as Day[])
    .filter((day) => day.date >= from && day.date <= to)
    .sort((a, b) => a.date.localeCompare(b.date));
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
    between(from, to).map((day) => ({
      serpKeywordId: day.serpKeywordId,
      date: day.date,
      status: "ok",
      depthRequested: 50,
      depthFetched: 50,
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
/* Both lists end at 30; keyword 2 has neither domain: both unknown there. */
const incomplete = () => [
  day(1, INCOMPLETE, { own: 1, rival: 2, length: 30 }),
  day(2, INCOMPLETE, { length: 30 }),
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
      day(2, BEFORE, { own: 8, length: 30 }),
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
