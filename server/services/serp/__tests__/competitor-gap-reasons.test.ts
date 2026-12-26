import { beforeEach, describe, expect, it, vi } from "vitest";

// RANKH-160: a blank point of the competitor views says why, and whose
// position was unknown: the own domain's or the competitor's.

type Row = {
  serpKeywordId: number;
  date: string;
  items: unknown;
  status: string;
  depthFetched: number | null;
  providerTaskId: string | null;
};

const data = vi.hoisted(() => ({ rows: [] as Row[] }));

vi.mock("#server/db", () => ({ db: {} }));
vi.mock("#server/repositories/account-quota.repo", () => ({
  findSerpDepthByProjectIds: async () => new Map([[1, 50]]),
}));
vi.mock("#server/repositories/tracked-keyword.repo", () => ({
  listByProject: async () => [
    { cuid: "kw1", keyword: "kw 1", serpKeywordId: 1, active: true },
  ],
}));
vi.mock("#server/repositories/tracked-competitor.repo", () => ({
  listByProject: async () => [{ cuid: "c", domain: "rival.de", label: null }],
}));
vi.mock("#server/repositories/serp-keyword-frequency-change.repo", () => ({
  listSince: async () => [],
}));
vi.mock("#server/repositories/serp-keyword.repo", () => ({
  findByIds: async () => [
    {
      id: 1,
      normalizedKeyword: "kw 1",
      locationCode: 2276,
      languageCode: "de",
      fetchFrequency: "high",
    },
  ],
  findVolumesByNormalizedKeywords: async () => [],
}));
vi.mock("#server/repositories/serp-measurement.repo", () => ({
  listByUnitsInRange: async (_ids: number[], from: string, to: string) =>
    data.rows
      .filter((row) => row.date >= from && row.date <= to)
      .map((row) => ({
        serpKeywordId: row.serpKeywordId,
        date: row.date,
        status: row.status,
        depthRequested: 50,
        depthFetched: row.depthFetched,
        providerTaskId: row.providerTaskId,
      })),
}));
vi.mock("#server/repositories/serp-ranking.repo", () => {
  const rows = async (_ids: number[], from: string, to: string) =>
    data.rows
      .filter((row) => row.date >= from && row.date <= to && row.items)
      .map((row) => ({ ...row, featureItems: [], seResultsCount: null }));
  return {
    listDateItemsAndFeatureItemsBySerpKeywordIdsInRange: rows,
    listDateItemsBySerpKeywordIdsInRange: rows,
  };
});

const { buildCompetitorBoard } = await import("../competitor-board");
const { buildCompetitorDetail } = await import("../competitor-detail");

/** A list of `length` results with the domains at the given places. */
function list(
  date: string,
  length: number,
  places: { own?: number; rival?: number },
): Row {
  const items = Array.from({ length }, (_, i) => {
    const domain =
      i + 1 === places.own
        ? "own.de"
        : i + 1 === places.rival
          ? "rival.de"
          : `o${i}.com`;
    return { rank: i + 1, domain, url: `https://${domain}/`, title: domain };
  });
  return {
    serpKeywordId: 1,
    date,
    items,
    status: length >= 50 ? "ok" : "partial",
    depthFetched: length,
    providerTaskId: "task",
  };
}

const missed = (date: string): Row => ({
  serpKeywordId: 1,
  date,
  items: null,
  status: "failed",
  depthFetched: null,
  providerTaskId: null,
});

const shortList = (of: "own" | "competitor") => ({
  kind: "shortList",
  count: 1,
  checkedDepth: 30,
  measuredOn: null,
  of,
});

const filters = (startDate: string, endDate: string) => ({
  startDate,
  endDate,
  compare: "previous" as const,
});

beforeEach(() => {
  data.rows = [
    list("2026-12-15", 50, { own: 3, rival: 5 }),
    list("2026-12-16", 30, { own: 3 }), // the rival is unknown
    list("2026-12-17", 30, { rival: 5 }), // the own domain is unknown
    missed("2026-12-18"),
    list("2026-12-19", 50, { own: 4, rival: 6 }),
  ];
});

describe("the reasons of the board's series", () => {
  it("say whose position was unknown, and none on a complete day", async () => {
    const board = await buildCompetitorBoard(
      1,
      "https://own.de/",
      filters("2026-12-15", "2026-12-19"),
    );
    const own = board.series.find((series) => series.own)!;
    const rival = board.series.find((series) => !series.own)!;

    expect(own.gaps).toEqual([
      { date: "2026-12-17", reasons: [shortList("own")] },
      {
        date: "2026-12-18",
        reasons: [
          {
            kind: "missed",
            count: 1,
            checkedDepth: null,
            measuredOn: null,
            of: "own",
          },
        ],
      },
    ]);
    expect(rival.gaps).toEqual([
      { date: "2026-12-16", reasons: [shortList("competitor")] },
      { date: "2026-12-17", reasons: [shortList("own")] },
      {
        date: "2026-12-18",
        reasons: [
          {
            kind: "missed",
            count: 1,
            checkedDepth: null,
            measuredOn: null,
            of: "own",
          },
        ],
      },
    ]);
    for (const series of board.series) {
      for (const point of series.points) {
        const reasons = series.gaps!.find((day) => day.date === point.date);
        expect(Boolean(reasons)).toBe(point.visibility === null);
      }
    }
  });

  it("give a blank week the reasons of the day that stands for it", async () => {
    // Over 90 days the board draws weeks. The week of the 14th to the 20th
    // has no complete day: its point is its newest day, the 18th, and the
    // short list of the 16th is not its reason.
    data.rows = [
      list("2026-09-01", 50, { own: 3, rival: 5 }),
      list("2026-12-16", 30, { rival: 5 }),
      missed("2026-12-18"),
    ];
    const board = await buildCompetitorBoard(
      1,
      "https://own.de/",
      filters("2026-09-01", "2026-12-20"),
    );
    const own = board.series.find((series) => series.own)!;

    expect(own.points.at(-1)).toMatchObject({
      date: "2026-12-18",
      visibility: null,
    });
    expect(own.gaps).toEqual([
      {
        date: "2026-12-18",
        reasons: [
          {
            kind: "missed",
            count: 1,
            checkedDepth: null,
            measuredOn: null,
            of: "own",
          },
        ],
      },
    ]);
  });
});

describe("the reasons of a competitor's page", () => {
  it("say per side why a point is blank", async () => {
    const detail = (await buildCompetitorDetail(
      1,
      "https://own.de/",
      "c",
      filters("2026-12-15", "2026-12-19"),
    ))!;

    expect(detail.seriesGaps!.map((day) => day.date)).toEqual([
      "2026-12-16",
      "2026-12-17",
      "2026-12-18",
    ]);
    expect(detail.seriesGaps![0]).toEqual({
      date: "2026-12-16",
      own: [],
      rival: [shortList("competitor")],
    });
    expect(detail.seriesGaps![1]).toEqual({
      date: "2026-12-17",
      own: [shortList("own")],
      rival: [shortList("own")],
    });
    for (const point of detail.series) {
      const day = detail.seriesGaps!.find((entry) => entry.date === point.date);
      expect((day?.own.length ?? 0) > 0).toBe(point.own.visibility === null);
      expect((day?.rival.length ?? 0) > 0).toBe(
        point.rival.visibility === null,
      );
    }
  });
});
