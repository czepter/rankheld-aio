import { describe, expect, it } from "vitest";

import {
  GOOD_CLS,
  GOOD_LCP_S,
  GOOD_TBT_MS,
  getClsStatus,
  getLcpStatus,
  getTbtStatus,
} from "#server/services/cwv/report";

import { GOOD_LAB_LIMITS, summaryOf } from "../lighthouse";

import type { AuditLighthouseCounts } from "#server/repositories/audit-lighthouse-run.repo";

const stats = {
  performance: 79.6,
  accessibility: 90.4,
  bestPractices: 100,
  seo: 88.5,
  lcp: 2.456,
  cls: 0.0456,
  tbt: 149.7,
  fcp: 1.234,
  speedIndex: 2_345.6,
  ttfb: 199.5,
  good: 3,
  measured: 4,
};

const counts = (values: Partial<AuditLighthouseCounts> = {}) => ({
  pending: 1,
  done: 4,
  failed: 2,
  averageMobile: 79.6,
  averageDesktop: null,
  byDevice: { mobile: stats },
  ...values,
});

describe("summaryOf", () => {
  it("keeps the counters and the rounded average score", () => {
    expect(summaryOf(counts())).toMatchObject({
      pending: 1,
      done: 4,
      failed: 2,
      averageScore: { mobile: 80, desktop: null },
    });
  });

  it("rounds the scores to whole numbers and the metrics to their precision", () => {
    expect(summaryOf(counts()).averages).toEqual({
      mobile: {
        performance: 80,
        accessibility: 90,
        bestPractices: 100,
        seo: 89,
        lcp: 2.46,
        cls: 0.046,
        tbt: 150,
        fcp: 1.23,
        speedIndex: 2_346,
        ttfb: 200,
        good: 3,
        measured: 4,
      },
      desktop: null,
    });
  });

  it("leaves a metric null that no measurement had, and never carries INP", () => {
    const summary = summaryOf(
      counts({
        byDevice: { desktop: { ...stats, cls: null, good: 0, measured: 0 } },
      }),
    );
    expect(summary.averages.mobile).toBeNull();
    expect(summary.averages.desktop).toMatchObject({
      cls: null,
      good: 0,
      measured: 0,
    });
    expect(Object.keys(summary.averages.desktop!)).not.toContain("inp");
  });
});

describe("the good rating of a lab measurement", () => {
  it("limits are the ones the other Core Web Vitals views rate by", () => {
    expect(GOOD_LAB_LIMITS).toEqual({ lcp: 2.5, cls: 0.1, tbt: 200 });
    expect([GOOD_LCP_S, GOOD_CLS, GOOD_TBT_MS]).toEqual([2.5, 0.1, 200]);
  });

  it.each([
    [getLcpStatus, GOOD_LCP_S, "good", 2.6, "needs-improvement"],
    [getClsStatus, GOOD_CLS, "good", 0.11, "needs-improvement"],
    [getTbtStatus, GOOD_TBT_MS, "good", 201, "needs-improvement"],
  ] as const)(
    "is good up to the limit and not above it",
    (rate, limit, good, over, worse) => {
      expect(rate(limit)).toBe(good);
      expect(rate(over)).toBe(worse);
    },
  );

  it("rates a long blocking time poor", () => {
    expect(getTbtStatus(600)).toBe("needs-improvement");
    expect(getTbtStatus(601)).toBe("poor");
  });
});
