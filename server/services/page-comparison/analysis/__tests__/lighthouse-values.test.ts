import { describe, expect, it } from "vitest";

import { lighthouseOf, medianRuns, valuesOfRun } from "../lighthouse-values";

const metrics = {
  lcp: 2.1,
  fid: null,
  cls: 0.05,
  inp: 180,
  ttfb: 300,
  fcp: 1.2,
  si: 2000,
  tbt: 120,
  tti: null,
};
const scores = {
  performanceScore: 91,
  accessibilityScore: 95,
  bestPracticesScore: 100,
  seoScore: 98,
  pwaScore: null,
};

const run = (over: Partial<ReturnType<typeof valuesOfRun>> = {}) => ({
  ...valuesOfRun({}, { metrics, scores, durationMs: 1000 }),
  ...over,
});

describe("valuesOfRun", () => {
  it("reads metrics, scores, byte weight and request count", () => {
    const result = {
      data: {
        audits: {
          "total-byte-weight": { numericValue: 1_234_567 },
          "network-requests": { details: { items: [{}, {}, {}] } },
        },
      },
    };
    expect(valuesOfRun(result, { metrics, scores, durationMs: 900 })).toEqual({
      performance: 91,
      accessibility: 95,
      bestPractices: 100,
      seo: 98,
      lcpSeconds: 2.1,
      cls: 0.05,
      tbtMs: 120,
      ttfbMs: 300,
      fcpSeconds: 1.2,
      speedIndexMs: 2000,
      totalByteWeight: 1_234_567,
      requestCount: 3,
      durationMs: 900,
    });
  });

  it("gives null for audits that are absent and unwraps without the envelope", () => {
    const values = valuesOfRun(
      { audits: {} },
      { metrics, scores, durationMs: 1 },
    );
    expect(values.totalByteWeight).toBeNull();
    expect(values.requestCount).toBeNull();
    expect(
      valuesOfRun(
        { audits: { "network-requests": { details: { items: [{}] } } } },
        { metrics, scores, durationMs: 1 },
      ).requestCount,
    ).toBe(1);
    expect(
      valuesOfRun(null, { metrics, scores, durationMs: 1 }).requestCount,
    ).toBeNull();
  });
});

describe("medianRuns", () => {
  it("takes the median of three", () => {
    const median = medianRuns([
      run({ performance: 70, lcpSeconds: 3 }),
      run({ performance: 90, lcpSeconds: 2.2 }),
      run({ performance: 80, lcpSeconds: 9 }),
    ]);
    expect(median).toMatchObject({ performance: 80, lcpSeconds: 3 });
  });

  it("takes the mean of two, scores rounded and metrics to 3 decimals", () => {
    const median = medianRuns([
      run({ performance: 70, cls: 0.1 }),
      run({ performance: 81, cls: 0.1234 }),
    ]);
    expect(median).toMatchObject({ performance: 76, cls: 0.112 });
  });

  it("ignores nulls and is null for an empty list", () => {
    const median = medianRuns([
      run({ lcpSeconds: null }),
      run({ lcpSeconds: 4 }),
      run({ lcpSeconds: null }),
    ]);
    expect(median?.lcpSeconds).toBe(4);
    expect(
      medianRuns([run({ cls: null }), run({ cls: null })])?.cls,
    ).toBeNull();
    expect(medianRuns([])).toBeNull();
  });
});

describe("lighthouseOf", () => {
  it("assembles the stored object", () => {
    const at = new Date("2026-12-14T10:00:00Z");
    const out = lighthouseOf("mobile", [run(), run()], null, "12.0.0", at);
    expect(out).toMatchObject({
      device: "mobile",
      runsRequested: 3,
      runsOk: 2,
      error: null,
      lighthouseVersion: "12.0.0",
      measuredAt: "2026-12-14T10:00:00.000Z",
    });
    expect(out.median).not.toBeNull();
    expect(lighthouseOf("desktop", [], "timeout", null, at, 1)).toMatchObject({
      median: null,
      runsRequested: 1,
      runsOk: 0,
      error: "timeout",
    });
  });
});
