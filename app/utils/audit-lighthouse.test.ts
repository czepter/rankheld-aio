import { describe, expect, it } from "vitest";

import {
  auditFindings,
  auditTotals,
  findingCount,
  type AuditLighthouseData,
  type AuditMeasurement,
} from "./audit-lighthouse";

const found = (id: string, savingsMs: number | null = null) => ({
  id,
  category: "performance" as const,
  title: id,
  description: "",
  score: 0,
  displayValue: null,
  savingsMs,
  savingsBytes: null,
  metricSavings: null,
});

const done = (
  audits: ReturnType<typeof found>[] | null,
  lcp = 2,
): AuditMeasurement => ({
  id: "m",
  status: "done",
  measuredAt: null,
  lighthouseVersion: null,
  runDurationMs: null,
  errorMessage: null,
  hasPayload: false,
  scores: null,
  metrics: {
    lcp,
    cls: null,
    tbt: 100,
    fcp: null,
    speedIndex: null,
    tti: null,
    ttfb: null,
  },
  ratings: {},
  failedAudits: audits ? [{ category: "performance", audits }] : audits,
});

const failed: AuditMeasurement = {
  ...done([]),
  status: "failed",
  metrics: null,
};

const data: AuditLighthouseData = {
  enabled: true,
  summary: {
    pending: 1,
    done: 3,
    failed: 1,
    averageScore: { mobile: 60, desktop: 90 },
    averages: { mobile: null, desktop: null },
  },
  pages: [
    {
      auditPageId: 1,
      url: "https://a.de/",
      reason: "start",
      pattern: null,
      mobile: done([found("rare", 900), found("common", 100)], 4),
      desktop: done([found("common")]),
    },
    {
      auditPageId: 2,
      url: "https://a.de/b",
      reason: "pattern",
      pattern: "/b/*",
      mobile: done([found("common", 300)], 2),
      desktop: failed,
    },
    {
      auditPageId: 3,
      url: "https://a.de/c",
      reason: "pattern",
      pattern: "/c/*",
      mobile: done(null),
      desktop: { ...failed, status: "pending" },
    },
  ],
  failures: [],
};

describe("audit Lighthouse aggregation", () => {
  it("counts affected pages against the pages with known findings", () => {
    const [common, rare] = auditFindings(data.pages);
    expect(common?.id).toBe("common");
    expect(common?.mobile).toMatchObject({
      affected: 2,
      total: 2,
      savingsMs: 200,
    });
    expect(common?.desktop).toMatchObject({ affected: 1, total: 1 });
    expect(common?.pages[1]?.desktop).toBe("unavailable");
    expect(rare?.pages).toHaveLength(1);
    expect(rare?.pages[0]?.desktop).toBeNull();
  });

  it("counts measured and open pages", () => {
    expect(auditTotals(data)).toMatchObject({
      pages: 3,
      measuredPages: 2,
      openPages: 1,
      measurements: 6,
      finished: 5,
      openMeasurements: 1,
      mobileDone: 3,
      desktopDone: 1,
      lcp: 8 / 3,
      tbt: 100,
    });
  });

  it("has no finding count without stored findings", () => {
    expect(findingCount(done(null))).toBeNull();
    expect(findingCount(failed)).toBeNull();
    expect(findingCount(done([found("a"), found("b")]))).toBe(2);
  });
});
