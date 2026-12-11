// One Lighthouse measurement of a URL, read into what the stores keep. Shared
// by the two routine CWV jobs and the audit's Lighthouse job, so that they
// cannot disagree about what a run is or how long it took.

import type {
  LighthouseDevice,
  LighthouseFailedAudit,
} from "~~/shared/types/lighthouse";

import {
  extractBrowserlessPerformance,
  hasAnyPerformanceMetric,
  runLighthouse,
  type BrowserlessLighthouseScores,
  type BrowserlessPerformanceMetrics,
} from "./browserless";
import { extractFailedAudits, lighthouseVersionOf } from "./lighthouse-result";

export type CwvMeasurement = {
  metrics: BrowserlessPerformanceMetrics;
  scores: BrowserlessLighthouseScores;
  failedAudits: LighthouseFailedAudit[];
  lighthouseVersion: string | null;
  /** Around the Browserless call, queue wait excluded. */
  durationMs: number;
  /** The Lighthouse result, for callers that keep it. */
  result: unknown;
};

/**
 * How long a failed measurement took. Kept beside the error rather than in a
 * wrapper: `toJobError` tells a permanent failure by its class.
 */
const failedDurations = new WeakMap<object, number>();

export async function measureUrl(
  url: string,
  device: LighthouseDevice,
  options: { signal?: AbortSignal } = {},
): Promise<CwvMeasurement> {
  const startedAt = Date.now();
  try {
    const result = await runLighthouse(url, device, options);
    const { metrics, scores } = extractBrowserlessPerformance(result);
    // A result without a single metric is a failed run, not a measurement of
    // nothing: stored as nulls it cannot be told from a page never measured.
    if (!hasAnyPerformanceMetric(metrics)) {
      throw new Error("Lighthouse returned no metrics");
    }
    return {
      metrics,
      scores,
      failedAudits: extractFailedAudits(result),
      lighthouseVersion: lighthouseVersionOf(result),
      durationMs: Date.now() - startedAt,
      result,
    };
  } catch (error) {
    if (typeof error === "object" && error !== null) {
      failedDurations.set(error, Date.now() - startedAt);
    }
    throw error;
  }
}

export const durationOf = (error: unknown): number | null =>
  typeof error === "object" && error !== null
    ? (failedDurations.get(error) ?? null)
    : null;
