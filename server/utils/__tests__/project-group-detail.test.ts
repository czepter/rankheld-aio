import { describe, expect, it } from "vitest";

import {
  aggregateKeywordGroupMetrics,
  type KeywordGroupQueryMetricRow,
} from "../project-group-detail";
import {
  aggregateProjectQueryDetail,
  type DailyProjectQueryTrendRow,
} from "../project-query-detail";

const metricRow = (
  query: string,
  clicks: number,
  impressions: number,
  position: number,
  recent: number,
  previous: number,
): KeywordGroupQueryMetricRow => ({
  query,
  clicks,
  impressions,
  positionWeightedTotal: position * impressions,
  positionWeight: impressions,
  recentWeightedTotal: recent * impressions,
  recentWeight: impressions,
  previousWeightedTotal: previous * impressions,
  previousWeight: impressions,
});

describe("aggregateKeywordGroupMetrics", () => {
  it("sums member metrics with an impression-weighted position and change", () => {
    const rows = [
      metricRow("hochzeitsfotograf berlin", 100, 1000, 5, 4, 6),
      metricRow("hochzeitsfotograf hamburg", 50, 500, 10, 9, 11),
    ];

    expect(aggregateKeywordGroupMetrics(rows)).toEqual({
      clicks: 150,
      impressions: 1500,
      ctr: 10,
      // (5*1000 + 10*500) / 1500 = 6.666… → 6.67
      position: 6.67,
      // previous (11500/1500=7.6667) - recent (8500/1500=5.6667) = 2.0
      change: 2,
    });
  });

  it("treats a single-row array as that query's own member metrics", () => {
    const rows = [metricRow("hochzeitsfotograf berlin", 100, 1000, 5, 4, 6)];
    expect(aggregateKeywordGroupMetrics(rows)).toEqual({
      clicks: 100,
      impressions: 1000,
      ctr: 10,
      position: 5,
      change: 2,
    });
  });

  it("returns null position/change and zero ctr when there is no data", () => {
    expect(aggregateKeywordGroupMetrics([])).toEqual({
      clicks: 0,
      impressions: 0,
      ctr: 0,
      position: null,
      change: null,
    });
  });
});

describe("group trend via aggregateProjectQueryDetail", () => {
  it("buckets multiple member queries' daily rows into one summed group trend", () => {
    // Two queries contribute to the same group; rows arrive unaggregated and the
    // detail aggregator sums clicks/impressions and weights position per date.
    const trendRows: DailyProjectQueryTrendRow[] = [
      { date: "2026-01-01", clicks: 10, impressions: 100, position: 5 }, // query A
      { date: "2026-01-01", clicks: 5, impressions: 50, position: 9 }, // query B
      { date: "2026-01-02", clicks: 20, impressions: 200, position: 4 }, // query A
    ];

    const detail = aggregateProjectQueryDetail(trendRows, [], []);

    expect(detail.trend).toEqual([
      // (5*100 + 9*50) / 150 = 6.333… → 6.33
      { date: "2026-01-01", clicks: 15, impressions: 150, position: 6.33 },
      { date: "2026-01-02", clicks: 20, impressions: 200, position: 4 },
    ]);
    expect(detail.lastDate).toBe("2026-01-02");
  });
});
