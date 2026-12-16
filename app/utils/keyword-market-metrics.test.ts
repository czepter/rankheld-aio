import { describe, expect, it } from "vitest";
import type {
  KeywordRankingDetail,
  RankHistoryPoint,
  SerpSnapshot,
} from "~~/shared/types/serp-rankings";
import { aheadMetric, cpcMetric, volumeMetric } from "./keyword-market-metrics";

const t = (key: string, params?: Record<string, unknown>) =>
  params ? `${key}:${Object.values(params).join(",")}` : key;

const detail = (over: Partial<KeywordRankingDetail>) =>
  ({
    searchVolume: 20,
    cpc: 1.3,
    monthlySearches: [{ year: 2026, month: 11, searchVolume: 10 }],
    lowTopOfPageBid: null,
    highTopOfPageBid: null,
    competitionIndex: null,
    ...over,
  }) as KeywordRankingDetail;

describe("volumeMetric", () => {
  it("opens the months under the volume tile", () => {
    const metric = volumeMetric(t, detail({}), "de")!;
    expect(metric).toMatchObject({ key: "volume", kind: "months" });
    expect(metric.months!.length).toBe(13);
  });

  it("is absent without a volume or without months", () => {
    expect(volumeMetric(t, detail({ searchVolume: null }), "de")).toBeNull();
    expect(volumeMetric(t, detail({ monthlySearches: [] }), "de")).toBeNull();
  });
});

describe("cpcMetric", () => {
  it("shows the bid range and the competition index", () => {
    const metric = cpcMetric(
      t,
      detail({
        lowTopOfPageBid: 0.8,
        highTopOfPageBid: 2.4,
        competitionIndex: 78,
      }),
      "de",
    )!;
    expect(metric.figures!.map((figure) => figure.value)).toEqual([
      "0,80 – 2,40 €",
      "detail.keyword.value.ofHundred:78",
    ]);
  });

  it("is absent when there is nothing beyond the tile", () => {
    expect(cpcMetric(t, detail({}), "de")).toBeNull();
  });
});

describe("aheadMetric", () => {
  const snapshot = {
    ownRank: 19,
    competitors: [
      { domain: "late.de", label: null, rank: 30 },
      { domain: "b.de", label: null, rank: 7 },
      { domain: "a.de", label: "A", rank: 2 },
      { domain: "gone.de", label: null, rank: null },
    ],
  } as unknown as SerpSnapshot;
  const point = (exactRank: number | null, ranks?: number[]) =>
    ({
      date: "2026-12-01",
      exactRank,
      competitorRanks: ranks?.map((rank, i) => ({
        domain: `${i}.de`,
        label: null,
        rank,
      })),
    }) as RankHistoryPoint;

  it("lists those above the own result, best first, with their links", () => {
    const metric = aheadMetric({
      t,
      snapshot,
      history: [],
      links: { "a.de": "/a" },
      subtitle: "",
    })!;
    expect(metric.figures!.map((f) => [f.label, f.to])).toEqual([
      ["A", "/a"],
      ["b.de", undefined],
    ]);
  });

  it("counts them per measured day", () => {
    const metric = aheadMetric({
      t,
      snapshot,
      history: [point(10, [3, 12]), point(null, [3, 12]), point(10)],
      links: {},
      subtitle: "",
    })!;
    expect(metric.series[0]!.points.map((p) => p.value)).toEqual([1, 2, null]);
  });
});
