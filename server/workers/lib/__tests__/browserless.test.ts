import { describe, expect, it } from "vitest";

import {
  extractBrowserlessPerformance,
  hasAnyPerformanceMetric,
} from "../browserless";

/**
 * A Lighthouse Result, trimmed to the fields the extractor reads. This is the
 * shape Browserless `/performance` actually answers with; the readers this
 * replaced looked for `data.metrics.lcp` and
 * `data.lighthouse.scores.performance`, which is why every `cwv_runs` row in
 * production carried NULL in every metric and every score column while the
 * job reported success.
 */
const lighthouseResult = {
  lighthouseVersion: "11.7.1",
  requestedUrl: "https://example.com/",
  audits: {
    "largest-contentful-paint": { numericValue: 2456.6 },
    "first-contentful-paint": { numericValue: 1200 },
    "cumulative-layout-shift": { numericValue: 0.02 },
    "interaction-to-next-paint": { numericValue: 180 },
    "max-potential-fid": { numericValue: 90 },
    "server-response-time": { numericValue: 210 },
    "speed-index": { numericValue: 3100 },
    "total-blocking-time": { numericValue: 340 },
    interactive: { numericValue: 4800 },
  },
  categories: {
    performance: { score: 0.92 },
    accessibility: { score: 0.88 },
    "best-practices": { score: 1 },
    seo: { score: 0.75 },
  },
};

describe("extractBrowserlessPerformance", () => {
  it("reads a Lighthouse Result wrapped in `data`, in the units the CWV thresholds use", () => {
    const { metrics, scores } = extractBrowserlessPerformance({
      data: lighthouseResult,
    });

    // Seconds: `getLcpStatus` compares against 2.5 / 4.
    expect(metrics.lcp).toBe(2.457);
    expect(metrics.fcp).toBe(1.2);
    // Milliseconds: `getInpStatus` compares against 200 / 500.
    expect(metrics.inp).toBe(180);
    expect(metrics.fid).toBe(90);
    expect(metrics.ttfb).toBe(210);
    expect(metrics.si).toBe(3100);
    // Milliseconds, the lab metric for responsiveness.
    expect(metrics.tbt).toBe(340);
    expect(metrics.tti).toBe(4800);
    expect(metrics.cls).toBe(0.02);

    // 0–1 in the report, 0–100 in the integer `cwv_runs.*_score` columns.
    expect(scores).toEqual({
      performanceScore: 92,
      accessibilityScore: 88,
      bestPracticesScore: 100,
      seoScore: 75,
      pwaScore: null,
    });
  });

  it("reads the same report unwrapped", () => {
    expect(extractBrowserlessPerformance(lighthouseResult).metrics.lcp).toBe(
      2.457,
    );
  });

  it("falls back to the older data.metrics shape, values untouched", () => {
    const { metrics, scores } = extractBrowserlessPerformance({
      data: {
        metrics: { lcp: 0, cls: 0.1, inp: 80 },
        lighthouse: { scores: { performance: 92 } },
      },
    });

    // 0 is a measurement, not an absence.
    expect(metrics.lcp).toBe(0);
    expect(metrics.cls).toBe(0.1);
    expect(scores.performanceScore).toBe(92);
  });

  it("reports no measurement for a response it cannot read", () => {
    for (const response of [
      undefined,
      {},
      { data: {} },
      { data: { audits: {}, categories: {} } },
      { data: { metrics: {} } },
    ]) {
      const { metrics } = extractBrowserlessPerformance(response);
      expect(hasAnyPerformanceMetric(metrics)).toBe(false);
    }

    expect(
      hasAnyPerformanceMetric(
        extractBrowserlessPerformance({ data: lighthouseResult }).metrics,
      ),
    ).toBe(true);
  });
});
