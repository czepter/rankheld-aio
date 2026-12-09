import { describe, expect, it } from "vitest";
import {
  getPerformanceMetricDefinition,
  getPerformanceTrendMetricValue,
  PERFORMANCE_CHART_METRICS,
  scalePerformanceTrend,
  type PerformanceTrendPoint,
} from "#shared/utils/project-performance-chart";

/**
 * The chart takes its labelled primary and secondary axis from the first two
 * SERIES, and series order is this array's order. Pinning the head of the
 * registry means a future insert fails here instead of silently re-labelling
 * the axes of every user whose saved selection contains a later metric.
 */
const PINNED_HEAD = [
  "clicks",
  "impressions",
  "ctr",
  "position",
  "queries",
  "queriesTop1",
  "queriesTop3",
  "queriesTop10",
  "rankingCount",
  "keywordsTop1",
];

const ONPAGE_METRICS = [
  "pagesLive",
  "pagesPending",
  "pagesUnreachable",
  "http2xx",
  "http3xx",
  "http4xx",
  "http5xx",
  "httpUnknown",
  "httpErrors",
  "cwvGoodPct",
  "sitemapCoveragePct",
  "lcpP75",
  "inpP75",
  "clsP75",
] as const;

describe("OnPage chart metrics", () => {
  it("keeps the existing registry order intact", () => {
    expect(
      PERFORMANCE_CHART_METRICS.slice(0, PINNED_HEAD.length).map((m) => m.key),
    ).toEqual(PINNED_HEAD);
  });

  it("appends the OnPage metrics after the pre-OnPage registry, in order", () => {
    const keys: string[] = PERFORMANCE_CHART_METRICS.map(
      (metric) => metric.key,
    );
    const indices = ONPAGE_METRICS.map((key) => keys.indexOf(key));

    // Later boards may append their own metrics in between — append-only is
    // the invariant, not contiguity.
    expect(indices[0]).toBe(keys.indexOf("bestWorstBand") + 1);
    expect(indices).toEqual([...indices].sort((a, b) => a - b));
  });

  it("resamples stock values with `last`, never `sum`", () => {
    for (const key of ONPAGE_METRICS) {
      expect(getPerformanceMetricDefinition(key).aggregation).toBe("last");
    }
  });

  it("reads each OnPage value off the trend point", () => {
    const point: PerformanceTrendPoint = {
      date: "2026-08-26",
      pagesLive: 1284,
      http4xx: 29,
      cwvGoodPct: 71,
    };

    expect(getPerformanceTrendMetricValue(point, "pagesLive")).toBe(1284);
    expect(getPerformanceTrendMetricValue(point, "http4xx")).toBe(29);
    expect(getPerformanceTrendMetricValue(point, "cwvGoodPct")).toBe(71);
    // Absent is absent, not zero — a day without a crawl measured nothing.
    expect(getPerformanceTrendMetricValue(point, "http5xx")).toBeNull();
  });

  it("takes the last measured day of a week, not the sum", () => {
    // Mon–Wed of one ISO week: 1.284 pages on the last measured day, not the
    // 3.724 a `sum` reducer would report.
    const week: PerformanceTrendPoint[] = [
      { date: "2026-08-24", pagesLive: 1200 },
      { date: "2026-08-25", pagesLive: 1240 },
      { date: "2026-08-26", pagesLive: 1284 },
    ];

    const [bucket] = scalePerformanceTrend(week, "week");

    expect(bucket?.pagesLive).toBe(1284);
  });

  it("carries the last measured value across a gap day", () => {
    const trailingGap: PerformanceTrendPoint[] = [
      { date: "2026-08-24", pagesLive: 1240 },
      { date: "2026-08-25", pagesLive: 1284 },
      { date: "2026-08-26" },
    ];

    const [bucket] = scalePerformanceTrend(trailingGap, "week");

    // The unmeasured day must not pull the bucket down to zero.
    expect(bucket?.pagesLive).toBe(1284);
  });
});
