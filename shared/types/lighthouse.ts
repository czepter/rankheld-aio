/** Vocabulary of the Lighthouse detail, shared by server and client. */

export const LIGHTHOUSE_DEVICES = ["mobile", "desktop"] as const;
export type LighthouseDevice = (typeof LIGHTHOUSE_DEVICES)[number];

/** In the order the categories are shown. */
export const LIGHTHOUSE_CATEGORIES = [
  "performance",
  "accessibility",
  "best-practices",
  "seo",
] as const;
export type LighthouseCategory = (typeof LIGHTHOUSE_CATEGORIES)[number];

/** One audit that a run did not pass, with what fixing it would save. */
export type LighthouseFailedAudit = {
  id: string;
  category: LighthouseCategory;
  /** As Lighthouse returns it (English). */
  title: string;
  description: string;
  /** 0 to 1; `null` for a binary audit that only says failed. */
  score: number | null;
  displayValue: string | null;
  savingsMs: number | null;
  savingsBytes: number | null;
  /** Milliseconds saved per metric, e.g. `{ LCP: 340 }`. */
  metricSavings: Record<string, number> | null;
};

export type LighthouseMetrics = {
  /** Seconds. */
  lcp: number | null;
  cls: number | null;
  /** Milliseconds. */
  tbt: number | null;
  /** Seconds. */
  fcp: number | null;
  /** Milliseconds. */
  speedIndex: number | null;
  tti: number | null;
  ttfb: number | null;
};

export type LighthouseScores = {
  performance: number | null;
  accessibility: number | null;
  bestPractices: number | null;
  seo: number | null;
};

/** Why an audit run measured a page. */
export type AuditLighthouseReason = "start" | "pattern";

export type AuditLighthouseStatus = "pending" | "done" | "failed";

/** Means over the finished measurements of one device in a run. */
export type LighthouseRunAverages = {
  /** Category scores, 0 to 100, rounded. */
  performance: number | null;
  accessibility: number | null;
  bestPractices: number | null;
  seo: number | null;
  /** Seconds. */
  lcp: number | null;
  cls: number | null;
  /** Milliseconds. */
  tbt: number | null;
  /** Seconds. */
  fcp: number | null;
  /** Milliseconds. */
  speedIndex: number | null;
  /** Milliseconds. */
  ttfb: number | null;
  /** Measurements whose LCP, CLS and TBT are all rated good. */
  good: number;
  /** Measurements that have all three values. */
  measured: number;
};

/** `summary.lighthouse` of an audit run. */
export type AuditLighthouseSummary = {
  pending: number;
  done: number;
  failed: number;
  /** Mean performance score of the finished measurements, per device. */
  averageScore: Record<LighthouseDevice, number | null>;
  /**
   * `null` for a device without a finished measurement. Lab values only,
   * never INP. Missing on runs from before it existed.
   */
  averages?: Record<LighthouseDevice, LighthouseRunAverages | null>;
};
