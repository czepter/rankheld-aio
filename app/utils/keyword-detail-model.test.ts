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
      } as SerpSnapshot,
      coverage: null,
    });
    expect(facts.find((fact) => fact.key === "movement")?.value).toBe("—");
  });
});
