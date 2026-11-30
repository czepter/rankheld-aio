import { describe, expect, it } from "vitest";
import {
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
} as KeywordRankingDetail;

const point = (date: string, gscClicks: number | null) =>
  ({
    date,
    exactRank: 4,
    gscClicks,
    serpMovement: null,
  }) as RankHistoryPoint;

describe("keyword KPIs", () => {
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
    ).toEqual(["position", "clicks", "impressions"]);
  });
});

describe("keyword facts of the period", () => {
  it("claims no SERP movement without an earlier snapshot", () => {
    const facts = keywordPeriodFacts({
      t,
      detail: { avgPosition: null, bestPosition: null } as KeywordRankingDetail,
      snapshot: {
        previousMeasuredAt: null,
        movement: { entered: 0, left: 0 },
      } as SerpSnapshot,
      coverage: null,
    });
    expect(facts.find((fact) => fact.key === "movement")?.value).toBe("—");
  });
});
