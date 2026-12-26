import { beforeEach, describe, expect, it, vi } from "vitest";

// RANKH-144: a day incomplete for the own domain is a gap for every
// participant, in the series as in the ranking and the duel.

const data = vi.hoisted(() => ({
  rows: [] as { serpKeywordId: number; date: string; items: unknown }[],
}));

vi.mock("#server/db", () => ({ db: {} }));
vi.mock("#server/repositories/account-quota.repo", () => ({
  findSerpDepthByProjectIds: async () => new Map([[1, 50]]),
}));
vi.mock("#server/repositories/tracked-keyword.repo", () => ({
  listByProject: async () =>
    [1, 2].map((id) => ({
      cuid: `kw${id}`,
      keyword: `kw ${id}`,
      serpKeywordId: id,
      active: true,
    })),
}));
vi.mock("#server/repositories/tracked-competitor.repo", () => ({
  listByProject: async () => [{ cuid: "c", domain: "rival.de", label: null }],
}));
vi.mock("#server/repositories/serp-keyword-frequency-change.repo", () => ({
  listSince: async () => [],
}));
vi.mock("#server/repositories/serp-keyword.repo", () => ({
  findByIds: async () =>
    [1, 2].map((id) => ({
      id,
      normalizedKeyword: `kw ${id}`,
      locationCode: 2276,
      languageCode: "de",
    })),
  findVolumesByNormalizedKeywords: async () => [],
}));
vi.mock("#server/repositories/serp-measurement.repo", () => ({
  listByUnitsInRange: async (_ids: number[], from: string, to: string) =>
    data.rows
      .filter((row) => row.date >= from && row.date <= to)
      .map((row) => ({
        serpKeywordId: row.serpKeywordId,
        date: row.date,
        status: "partial",
        depthRequested: 50,
        depthFetched: 20,
      })),
}));
vi.mock("#server/repositories/serp-ranking.repo", () => {
  const rows = async (_ids: number[], from: string, to: string) =>
    data.rows
      .filter((row) => row.date >= from && row.date <= to)
      .map((row) => ({ ...row, featureItems: [], seResultsCount: null }));
  return {
    listDateItemsAndFeatureItemsBySerpKeywordIdsInRange: rows,
    listDateItemsBySerpKeywordIdsInRange: rows,
  };
});

const { buildCompetitorBoard } = await import("../competitor-board");
const { buildCompetitorDetail } = await import("../competitor-detail");

const BEFORE = "2026-12-23";
const INCOMPLETE = "2026-12-24";

/** A list ending at 20, before Platz 30: a domain missing from it is unknown,
    not unranked (RANKH-169). */
function row(serpKeywordId: number, date: string, own?: number) {
  const items = Array.from({ length: 20 }, (_, i) => {
    const domain =
      i + 1 === own ? "own.de" : i + 1 === 2 ? "rival.de" : `o${i}.com`;
    return { rank: i + 1, domain, url: `https://${domain}/`, title: domain };
  });
  return { serpKeywordId, date, items };
}

const filters = (startDate: string) => ({
  startDate,
  endDate: INCOMPLETE,
  compare: "previous" as const,
});
const board = (startDate: string) =>
  buildCompetitorBoard(1, "https://own.de/", filters(startDate));
const detail = async (startDate: string) =>
  (await buildCompetitorDetail(1, "https://own.de/", "c", filters(startDate)))!;

const gap = { visibility: null, avgPosition: null, coverage: null };

beforeEach(() => {
  data.rows = [
    row(1, BEFORE, 5),
    row(2, BEFORE, 8),
    row(1, INCOMPLETE, 5),
    row(2, INCOMPLETE),
  ];
});

describe("a day incomplete for the own domain", () => {
  it("is unknown in the ranking and a gap in the series of a one day window", async () => {
    const found = await board(INCOMPLETE);

    expect(found.meta.asOf).toBeNull();
    expect(found.ranking.find((line) => !line.own)!.visibility).toBeNull();
    for (const series of found.series) {
      expect(series.points).toEqual([{ date: INCOMPLETE, ...gap }]);
    }
  });

  it("gaps the competitor on that day only", async () => {
    const found = await board(BEFORE);
    const rival = found.series.find((series) => !series.own)!;

    expect(rival.points[0]!.visibility).toEqual(expect.any(Number));
    expect(rival.points[1]).toEqual({ date: INCOMPLETE, ...gap });
    expect(found.ranking.find((line) => !line.own)!.visibility).toBe(
      rival.points[0]!.visibility,
    );
  });

  it("is a gap on both sides of the competitor's duel", async () => {
    const one = await detail(INCOMPLETE);
    expect(one.duel.visibility.rival).toBeNull();
    expect(one.series).toEqual([{ date: INCOMPLETE, own: gap, rival: gap }]);

    const two = await detail(BEFORE);
    expect(two.series[0]!.rival.visibility).toEqual(expect.any(Number));
    expect(two.series[1]).toEqual({ date: INCOMPLETE, own: gap, rival: gap });
  });
});
