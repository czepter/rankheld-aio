import { describe, expect, it } from "vitest";
import {
  historyGapDays,
  keywordChartMetrics,
  keywordKpis,
  keywordPeriodFacts,
} from "./keyword-detail-model";
import { germanT } from "../test/locale-t";
import type {
  KeywordRankingDetail,
  RankHistoryPoint,
  SerpSnapshot,
} from "~~/shared/types/serp-rankings";

const t = (key: string) => key;

const detail = {
  position: 6,
  change: 8,
  pending: false,
  lastMeasuredAt: "2026-11-29",
  searchVolume: null,
  measuredDays: 0,
  foundDays: 0,
  compareSites: { measuredDays: 0, onPageDays: 0, ownDays: 0, latest: null },
} as unknown as KeywordRankingDetail;

const point = (date: string, gscClicks: number | null) =>
  ({
    date,
    exactRank: 4,
    gscClicks,
    serpMovement: null,
  }) as RankHistoryPoint;

describe("keyword KPIs", () => {
  it("says unknown with the checked depth when the list ended early", () => {
    const [position] = keywordKpis({
      t: germanT,
      detail: {
        ...detail,
        position: null,
        positionUnknown: true,
        checkedDepth: 30,
      },
      snapshot: null,
      row: null,
      deltas: null,
    });

    expect(position).toMatchObject({
      value: "unbekannt",
      change: "nur bis Platz 30 geprüft",
      tone: "neutral",
    });
  });

  it("does not turn the already improvement-signed rank change around", () => {
    const climbed = keywordKpis({
      t: germanT,
      detail,
      snapshot: null,
      row: null,
      deltas: null,
    })[0]!;
    expect(climbed.change).toBe("8 besser");
    expect(climbed.tone).toBe("better");

    const dropped = keywordKpis({
      t: germanT,
      detail: { ...detail, change: -4 },
      snapshot: null,
      row: null,
      deltas: null,
    })[0]!;
    expect(dropped.change).toBe("4 schlechter");
    expect(dropped.tone).toBe("worse");
  });

  /* A spot in the similar-sites block is no ranking. */
  it("keeps the dash and names the block when only the block has the domain", () => {
    const item = keywordKpis({
      t: germanT,
      detail: {
        ...detail,
        position: null,
        compareSites: {
          measuredDays: 3,
          onPageDays: 2,
          ownDays: 1,
          latest: { blockPosition: 7, ownPosition: 2, url: null },
        },
      },
      snapshot: null,
      row: null,
      deltas: null,
    })[0]!;

    expect(item.value).toBe("—");
    expect(item.change).toBe("Im Block");
    expect(item.tone).toBe("neutral");
  });

  it("leaves out what no source has", () => {
    expect(
      keywordKpis({
        t,
        detail: { ...detail, pending: true, lastMeasuredAt: null },
        snapshot: null,
        row: null,
        deltas: null,
      }),
    ).toEqual([]);
  });
});

describe("keyword KPIs: market numbers", () => {
  const base = { ...detail, searchVolume: 320 } as KeywordRankingDetail;
  const run = (
    over: Partial<KeywordRankingDetail>,
    snapshot: SerpSnapshot | null = null,
    row: unknown = null,
  ) =>
    keywordKpis({
      t: germanT,
      detail: { ...base, ...over } as KeywordRankingDetail,
      snapshot,
      row: row as never,
      deltas: null,
    });

  it("shows the search volume as a monthly average with a 12-bar chart, current month marked", () => {
    const months = Array.from({ length: 12 }, (_, index) => ({
      year: 2026,
      month: index + 1,
      searchVolume: 100 + index,
    }));
    const volume = run({ monthlySearches: months }).find(
      (item) => item.key === "volume",
    )!;
    expect(volume.unit).toBe("Ø/Monat");
    expect(volume.bars).toHaveLength(12);
    expect(volume.bars!.filter((bar) => bar.current)).toHaveLength(1);
    expect(volume.bars![11]!.current).toBe(true);
  });

  it("leaves the chart out when no months are stored", () => {
    const volume = run({ monthlySearches: [] }).find(
      (item) => item.key === "volume",
    )!;
    expect(volume.bars).toBeUndefined();
    expect(volume.change).toBe("pro Monat");
  });

  it("shows the cost per click in German format with the competition", () => {
    const cpc = run({ cpc: 1.85, competition: "MEDIUM" }).find(
      (item) => item.key === "cpc",
    )!;
    expect(cpc.value).toBe("1,85");
    expect(cpc.unit).toBe("€");
    expect(cpc.change).toBe("Wettbewerb mittel");
  });

  it("omits the cost per click when unknown", () => {
    expect(run({ cpc: null }).some((item) => item.key === "cpc")).toBe(false);
  });

  it("adds the place on the page under the position", () => {
    const snapshot = {
      ownRank: 16,
      competitors: [],
      items: [{ rank: 16, rankAbsolute: 23 }],
    } as unknown as SerpSnapshot;
    expect(run({}, snapshot)[0]!.note).toBe("auf der Seite an Stelle 23");
    expect(run({})[0]!.note).toBeUndefined();
  });

  it("keeps the strip at six cells by dropping the CTR", () => {
    const row = {
      position: 6,
      clicks: 1,
      impressions: 10,
      ctr: 0.1,
    };
    const keys = run(
      { cpc: 1, competition: null },
      {
        ownRank: null,
        items: [],
        competitors: [{ rank: 1 }],
      } as unknown as SerpSnapshot,
      row,
    ).map((item) => item.key);
    expect(keys.length).toBeLessThanOrEqual(6);
    expect(keys).not.toContain("ctr");
  });
});

describe("keyword chart", () => {
  const input = {
    t,
    tracked: true,
    daily: true,
    ownName: "own.de",
    history: [point("2026-11-28", null), point("2026-11-29", 0)],
    gscTrend: null,
    countryFiltered: false,
  };

  it("keeps a day without GSC clicks empty instead of zero", () => {
    const clicks = keywordChartMetrics(input).find((m) => m.key === "clicks")!;
    expect(clicks.series[0]!.points.map((p) => p.value)).toEqual([null, 0]);
  });

  it("offers impressions only with a query and movement only when tracked", () => {
    expect(keywordChartMetrics(input).map((m) => m.key)).toEqual([
      "position",
      "clicks",
      "serpMovement",
    ]);
    expect(
      keywordChartMetrics({ ...input, tracked: false, gscTrend: [] }).map(
        (m) => m.key,
      ),
    ).toEqual(["position", "clicks", "impressions", "ctr"]);
  });
});

describe("keyword facts of the period", () => {
  it("says how many measured days the average rests on", () => {
    const facts = keywordPeriodFacts({
      t: germanT,
      detail: {
        ...detail,
        avgPosition: 4,
        avgPositionDelta: null,
        bestPosition: null,
        worstPosition: null,
        gscAvgPosition: null,
        gscClicks: null,
        measuredDays: 28,
        foundDays: 3,
      },
      snapshot: null,
      coverage: null,
    });

    expect(facts.map((fact) => fact.key)).toEqual(["avgPosition", "foundRate"]);
    expect(facts[1]).toMatchObject({
      label: "Fundquote",
      value: "Gefunden an 3 von 28 Messtagen · wenige Funde",
    });
  });

  it("claims no SERP movement without an earlier snapshot", () => {
    const facts = keywordPeriodFacts({
      t,
      detail: { avgPosition: null, bestPosition: null } as KeywordRankingDetail,
      snapshot: {
        previousMeasuredAt: null,
        movement: { entered: 0, left: 0 },
        comparedDepth: null,
      } as SerpSnapshot,
      coverage: null,
    });
    expect(facts.find((fact) => fact.key === "movement")?.value).toBe("—");
  });
});

// RANKH-137 points 1 and 2: the keyword's own course follows RANKH-160.
describe("keyword position chart across days with unknown positions", () => {
  const day = (
    date: string,
    exactRank: number | null,
    extra: Partial<RankHistoryPoint> = {},
  ) =>
    ({
      date,
      exactRank,
      rankUnknown: false,
      checkedDepth: 100,
      gscClicks: null,
      serpMovement: null,
      ...extra,
    }) as RankHistoryPoint;
  const history = [
    day("2026-12-20", 5),
    day("2026-12-21", null, { rankUnknown: true, checkedDepth: 30 }),
    day("2026-12-22", null),
    day("2026-12-23", 7),
  ];
  const position = (tracked: boolean) =>
    keywordChartMetrics({
      t,
      tracked,
      daily: true,
      ownName: "own.de",
      history,
      gscTrend: tracked ? null : [],
      countryFiltered: false,
    }).find((metric) => metric.key === "position")!;

  it("names only the short-list day as a gap, with its depth", () => {
    expect(historyGapDays(history, "own")).toEqual([
      {
        date: "2026-12-21",
        reasons: [
          {
            kind: "shortList",
            count: 1,
            checkedDepth: 30,
            measuredOn: null,
            of: "own",
          },
        ],
      },
    ]);
  });

  it("bridges the gap and never invents a value for it", () => {
    const metric = position(true);
    const own = metric.series[0]!;

    expect(metric.bridgeGaps).toBe(true);
    expect(own.gaps?.map((gap) => gap.date)).toEqual(["2026-12-21"]);
    expect(own.points.map((point) => point.value)).toEqual([5, null, null, 7]);
  });

  it("leaves the Search Console course without bridges", () => {
    expect(position(false).bridgeGaps).toBe(false);
    expect(position(false).series[0]!.gaps).toBeUndefined();
  });

  it("gives each competitor the short-list days it is missing from", () => {
    const rank = (domain: string, value: number) => ({
      domain,
      label: null,
      rank: value,
    });
    const rivals = [
      day("2026-12-20", 5, {
        competitorRanks: [rank("a.de", 3), rank("b.de", 8)],
      }),
      /* Own page known, list short without a.de: only a.de is unknown. */
      day("2026-12-21", 4, {
        listShort: true,
        checkedDepth: 30,
        competitorRanks: [rank("b.de", 9)],
      }),
      /* Own page unknown, but the list was complete for nobody else to be
         missing from: a.de really is not on it. */
      day("2026-12-22", null, {
        rankUnknown: true,
        listShort: true,
        checkedDepth: 30,
        competitorRanks: [rank("a.de", 2), rank("b.de", 9)],
      }),
      /* Complete list without a.de: not found, no bridge. */
      day("2026-12-23", 6, { competitorRanks: [rank("b.de", 7)] }),
    ];

    expect(
      historyGapDays(rivals, "competitor", "a.de").map((gap) => gap.date),
    ).toEqual(["2026-12-21"]);
    expect(historyGapDays(rivals, "competitor", "b.de")).toEqual([]);
    expect(historyGapDays(rivals, "own").map((gap) => gap.date)).toEqual([
      "2026-12-22",
    ]);

    const metric = keywordChartMetrics({
      t,
      tracked: true,
      daily: true,
      ownName: "own.de",
      history: rivals,
      gscTrend: null,
      countryFiltered: false,
    }).find((entry) => entry.key === "position")!;
    const byKey = new Map(metric.series.map((line) => [line.key, line]));
    expect(byKey.get("a.de")!.gaps!.map((gap) => gap.date)).toEqual([
      "2026-12-21",
    ]);
    expect(byKey.get("a.de")!.gaps![0]!.reasons[0]!.of).toBe("competitor");
    expect(byKey.get("b.de")!.gaps).toEqual([]);
  });
});
