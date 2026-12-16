import type {
  BrowserlessLighthouseScores,
  BrowserlessPerformanceMetrics,
} from "#server/workers/lib/browserless";
import type { LighthouseDevice } from "~~/shared/types/lighthouse";
import type {
  ComparisonLighthouse,
  LighthouseRunValues,
} from "~~/shared/types/page-comparison";

type Run = LighthouseRunValues & { durationMs: number };

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

const numeric = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

function resultOf(response: unknown): Record<string, unknown> | undefined {
  const envelope = asRecord(response);
  return asRecord(envelope?.data) ?? envelope;
}

export function valuesOfRun(
  result: unknown,
  measurement: {
    metrics: BrowserlessPerformanceMetrics;
    scores: BrowserlessLighthouseScores;
    durationMs: number;
  },
): Run {
  const audits = asRecord(resultOf(result)?.audits);
  const items = asRecord(
    asRecord(audits?.["network-requests"])?.details,
  )?.items;
  const { metrics, scores } = measurement;
  return {
    performance: scores.performanceScore,
    accessibility: scores.accessibilityScore,
    bestPractices: scores.bestPracticesScore,
    seo: scores.seoScore,
    lcpSeconds: metrics.lcp,
    cls: metrics.cls,
    tbtMs: metrics.tbt,
    ttfbMs: metrics.ttfb,
    fcpSeconds: metrics.fcp,
    speedIndexMs: metrics.si,
    totalByteWeight: numeric(
      asRecord(audits?.["total-byte-weight"])?.numericValue,
    ),
    requestCount: Array.isArray(items) ? items.length : null,
    durationMs: measurement.durationMs,
  };
}

const SCORE_KEYS = ["performance", "accessibility", "bestPractices", "seo"];
const VALUE_KEYS: (keyof LighthouseRunValues)[] = [
  "performance",
  "accessibility",
  "bestPractices",
  "seo",
  "lcpSeconds",
  "cls",
  "tbtMs",
  "ttfbMs",
  "fcpSeconds",
  "speedIndexMs",
  "totalByteWeight",
  "requestCount",
];

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[middle]!
    : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

export function medianRuns(runs: Run[]): LighthouseRunValues | null {
  if (runs.length === 0) return null;
  const out = {} as Record<keyof LighthouseRunValues, number | null>;
  for (const key of VALUE_KEYS) {
    const value = median(
      runs.map((run) => run[key]).filter((v): v is number => v !== null),
    );
    out[key] =
      value === null
        ? null
        : SCORE_KEYS.includes(key)
          ? Math.round(value)
          : Math.round(value * 1000) / 1000;
  }
  return out;
}

export function lighthouseOf(
  device: LighthouseDevice,
  runs: Run[],
  error: ComparisonLighthouse["error"],
  version: string | null,
  at: Date,
  runsRequested = 3,
): ComparisonLighthouse {
  return {
    device,
    runsRequested,
    runsOk: runs.length,
    median: medianRuns(runs),
    runs,
    lighthouseVersion: version,
    error,
    measuredAt: at.toISOString(),
  };
}
