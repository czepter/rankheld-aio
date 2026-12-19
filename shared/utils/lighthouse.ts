/**
 * How Lighthouse numbers read, on the page detail and on the audit run. Both
 * word the same finding the same way, so the rules live here once.
 */
import {
  LIGHTHOUSE_CATEGORIES,
  type LighthouseCategory,
  type LighthouseDevice,
  type LighthouseFailedAudit,
  type LighthouseMetrics,
  type LighthouseScores,
} from "~~/shared/types/lighthouse";

export type LighthouseRating = "good" | "needs-improvement" | "poor";

export const RATING_TONE = {
  good: "ok",
  "needs-improvement": "warn",
  poor: "bad",
} as const satisfies Record<LighthouseRating, string>;

export const scoreRating = (score: number): LighthouseRating =>
  score >= 90 ? "good" : score >= 50 ? "needs-improvement" : "poor";

const number = (value: number, digits: number) =>
  new Intl.NumberFormat("de-DE", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);

/** "3,9 s" */
export const formatSeconds = (seconds: number) => `${number(seconds, 1)} s`;

/** "1,2 s" from a second on, else to the nearest ten "900 ms". */
export function formatLighthouseDuration(ms: number) {
  if (ms >= 1000) return formatSeconds(ms / 1000);
  return `${number(Math.round(ms / 10) * 10, 0)} ms`;
}

/** "340 KB", from 1024 KB on "1,2 MB". */
export function formatBytes(bytes: number) {
  const kb = bytes / 1024;
  if (kb >= 1024) return `${number(kb / 1024, 1)} MB`;
  return `${number(Math.max(1, Math.round(kb)), 0)} KB`;
}

export const METRIC_KEYS = [
  "lcp",
  "cls",
  "tbt",
  "fcp",
  "speedIndex",
  "tti",
  "ttfb",
] as const;
export type MetricKey = (typeof METRIC_KEYS)[number];

export function formatMetric(key: MetricKey, value: number) {
  if (key === "cls") return number(value, 2);
  if (key === "lcp" || key === "fcp") return formatSeconds(value);
  if (key === "speedIndex" || key === "tti") return formatSeconds(value / 1000);
  return `${number(value, 0)} ms`;
}

type Savings = Pick<LighthouseFailedAudit, "savingsMs" | "savingsBytes">;

/** What fixing saves, "1,2 s" or "340 KB"; null when Lighthouse names none. */
export function formatSaving(audit: Savings): string | null {
  if (audit.savingsMs && audit.savingsMs > 0)
    return formatLighthouseDuration(audit.savingsMs);
  if (audit.savingsBytes && audit.savingsBytes > 0)
    return formatBytes(audit.savingsBytes);
  return null;
}

/** "FCP ca. 1,2 s · LCP ca. 900 ms"; null without a per-metric saving. */
export function formatMetricSavings(
  savings: Record<string, number> | null,
  about: (value: string) => string,
): string | null {
  const parts = Object.entries(savings ?? {})
    .filter(([, ms]) => ms > 0)
    .map(
      ([metric, ms]) =>
        `${metric} ${metric === "CLS" ? number(ms, 2) : about(formatLighthouseDuration(ms))}`,
    );
  return parts.length > 0 ? parts.join(" · ") : null;
}

/** The text without Markdown links to reading material and without backticks. */
export const plainDescription = (description: string) =>
  description
    .replace(/\s*\[(?:Learn|More)[^\]]*\]\([^)]*\)\.?/gi, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/`/g, "")
    .trim();

/** Why a run failed: the timeout gets words of its own. */
export const isTimeout = (message: string) =>
  /timeout|timed out/i.test(message);

export type FailedGroups =
  | Array<{ category: LighthouseCategory; audits: LighthouseFailedAudit[] }>
  | null
  | undefined;

export type DeviceAudits = Partial<Record<LighthouseDevice, FailedGroups>>;

/** One finding with what each device said; `null` there means passed. */
export type MergedFinding = {
  id: string;
  category: LighthouseCategory;
  title: string;
  description: string;
  mobile: LighthouseFailedAudit | null;
  desktop: LighthouseFailedAudit | null;
};

const worst = (finding: MergedFinding, key: "savingsMs" | "savingsBytes") =>
  Math.max(finding.mobile?.[key] ?? 0, finding.desktop?.[key] ?? 0);

/** Largest saving first: time, then weight, then the title. */
export function mergeFindings(devices: DeviceAudits): MergedFinding[] {
  const merged = new Map<string, MergedFinding>();
  for (const device of ["mobile", "desktop"] as const) {
    for (const group of devices[device] ?? []) {
      for (const audit of group.audits) {
        const finding = merged.get(audit.id) ?? {
          id: audit.id,
          category: audit.category,
          title: audit.title,
          description: audit.description,
          mobile: null,
          desktop: null,
        };
        finding[device] = audit;
        merged.set(audit.id, finding);
      }
    }
  }
  return [...merged.values()].sort(
    (a, b) =>
      worst(b, "savingsMs") - worst(a, "savingsMs") ||
      worst(b, "savingsBytes") - worst(a, "savingsBytes") ||
      a.title.localeCompare(b.title),
  );
}

export function countByCategory(
  findings: ReadonlyArray<{ category: LighthouseCategory }>,
): Record<LighthouseCategory, number> {
  const counts = Object.fromEntries(
    LIGHTHOUSE_CATEGORIES.map((category) => [category, 0]),
  ) as Record<LighthouseCategory, number>;
  for (const finding of findings) counts[finding.category] += 1;
  return counts;
}

/** The answer of the page's Lighthouse route, for one device. */
export type PageLighthouseView = {
  device: LighthouseDevice;
  page: { cuid: string; url: string };
  /** The canonical page the runs belong to, which may be another. */
  measuredPage: { cuid: string; url: string };
  measured: boolean;
  capturedAt: string | null;
  lighthouseVersion: string | null;
  runDurationMs: number | null;
  scores: LighthouseScores | null;
  metrics: LighthouseMetrics | null;
  ratings: Partial<Record<keyof LighthouseMetrics, LighthouseRating>>;
  failedAudits: FailedGroups;
  /** The latest run of this device failed after the last success. */
  error: { message: string; at: string } | null;
  history: Array<{
    at: string;
    performanceScore: number | null;
    lcp: number | null;
    errorMessage: string | null;
    runDurationMs: number | null;
  }>;
  serviceConfigured: boolean;
};

export type PageLighthouseDevices = Record<
  LighthouseDevice,
  PageLighthouseView | null
>;

/** What a failed run is called; with the time it ran for, when known. */
export function failureReason(
  t: (key: string, values?: Record<string, unknown>) => string,
  message: string,
  runDurationMs: number | null | undefined,
) {
  if (!isTimeout(message)) return t("lighthouse.failed");
  return runDurationMs
    ? t("lighthouse.timeoutAfter", {
        seconds: Math.round(runDurationMs / 1000),
      })
    : t("lighthouse.timeout");
}

/** One device's findings in the order of `mergeFindings`. */
export const deviceFindings = (
  device: LighthouseDevice,
  groups: FailedGroups,
): LighthouseFailedAudit[] =>
  mergeFindings({ [device]: groups }).flatMap(
    (finding) => finding[device] ?? [],
  );

/** How long a finding's bar is, against the largest saving of its kind. */
export function savingPercent(audit: Savings, all: readonly Savings[]): number {
  const key = audit.savingsMs ? "savingsMs" : "savingsBytes";
  const max = Math.max(0, ...all.map((other) => other[key] ?? 0));
  return max > 0 ? ((audit[key] ?? 0) / max) * 100 : 0;
}
