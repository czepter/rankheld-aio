import type {
  FailedRunRow,
  VitalsTransitionRow,
} from "#server/repositories/cwv-run.repo";
import type { PageIdentityRow } from "#server/repositories/page.repo";
import { ONPAGE_EVENT_THRESHOLDS as LIMITS } from "~~/shared/utils/onpage-event-thresholds";
import type {
  CwvBucket,
  CwvMetric,
  OnpageEvent,
} from "~~/shared/types/onpage-events";

/**
 * Core Web Vitals events: a run against the previous successful run of the
 * same page and device, and only when a metric changes its rating. Google's
 * thresholds; LCP is stored in seconds, INP in milliseconds, CLS has no unit.
 */

const THRESHOLDS: Record<CwvMetric, { good: number; poor: number }> = {
  LCP: { good: 2.5, poor: 4 },
  INP: { good: 200, poor: 500 },
  CLS: { good: 0.1, poor: 0.25 },
};

const RANK: Record<CwvBucket, number> = {
  good: 0,
  "needs-improvement": 1,
  poor: 2,
};

export function cwvBucket(metric: CwvMetric, value: number): CwvBucket {
  const limit = THRESHOLDS[metric];
  if (value <= limit.good) return "good";
  if (value <= limit.poor) return "needs-improvement";
  return "poor";
}

export function deriveCwvEvents(
  rows: readonly VitalsTransitionRow[],
  pages: ReadonlyMap<number, PageIdentityRow>,
): OnpageEvent[] {
  const events: OnpageEvent[] = [];

  for (const row of rows) {
    const page = pages.get(row.pageId);
    if (!page) continue;
    const device = row.device === "desktop" ? "desktop" : "mobile";

    const metrics: Array<[CwvMetric, number | null, number | null]> = [
      ["LCP", row.prevLcp, row.lcp],
      ["INP", row.prevInp, row.inp],
      ["CLS", row.prevCls, row.cls],
    ];

    const scores: Array<["performance" | "seo", number | null, number | null]> =
      [
        ["performance", row.prevPerformanceScore, row.performanceScore],
        ["seo", row.prevSeoScore, row.seoScore],
      ];
    for (const [scoreMetric, before, after] of scores) {
      if (before === null || after === null) continue;
      const delta = after - before;
      if (Math.abs(delta) < LIMITS.lighthouseDelta) continue;
      const fell = delta < 0;
      events.push({
        id: `lighthouse-${fell ? "dropped" : "rose"}:${page.cuid}:${row.capturedMs}:${scoreMetric}:${device}`,
        kind: fell ? "lighthouse-dropped" : "lighthouse-rose",
        category: "cwv",
        severity: fell ? "warn" : "info",
        recovery: false,
        at: new Date(row.capturedMs).toISOString(),
        count: 1,
        pageCuid: page.cuid,
        sitemapCuid: null,
        url: page.url,
        data: { scoreMetric, scoreFrom: before, scoreTo: after, device },
      });
    }

    for (const [metric, before, after] of metrics) {
      if (before === null || after === null) continue;
      const bucketFrom = cwvBucket(metric, before);
      const bucketTo = cwvBucket(metric, after);
      if (bucketFrom === bucketTo) continue;

      const worse = RANK[bucketTo] > RANK[bucketFrom];
      events.push({
        id: `cwv-${worse ? "worse" : "better"}:${page.cuid}:${row.capturedMs}:${metric}:${device}`,
        kind: worse ? "cwv-worse" : "cwv-better",
        category: "cwv",
        severity: worse ? (bucketTo === "poor" ? "err" : "warn") : "info",
        recovery: !worse,
        at: new Date(row.capturedMs).toISOString(),
        count: 1,
        pageCuid: page.cuid,
        sitemapCuid: null,
        url: page.url,
        data: {
          metric,
          valueFrom: before,
          valueTo: after,
          bucketFrom,
          bucketTo,
          device,
        },
      });
    }
  }

  return events;
}

/**
 * A run that failed after one that worked. Failures that follow each other
 * for the same page and device are one row at the first, with their number.
 */
export function deriveCwvFailures(
  rows: readonly FailedRunRow[],
  pages: ReadonlyMap<number, PageIdentityRow>,
): OnpageEvent[] {
  const open = new Map<string, OnpageEvent>();
  const events: OnpageEvent[] = [];

  for (const row of [...rows].sort((a, b) => a.capturedMs - b.capturedMs)) {
    const page = pages.get(row.pageId);
    if (!page) continue;
    const device = row.device === "desktop" ? "desktop" : "mobile";
    const key = `${row.pageId}:${device}`;

    if (row.previousWorked) {
      const event: OnpageEvent = {
        id: `cwv-run-failed:${page.cuid}:${row.capturedMs}:${device}`,
        kind: "cwv-run-failed",
        category: "cwv",
        severity: "warn",
        recovery: false,
        at: new Date(row.capturedMs).toISOString(),
        count: 1,
        pageCuid: page.cuid,
        sitemapCuid: null,
        url: page.url,
        data: { errorMessage: row.errorMessage, device },
      };
      open.set(key, event);
      events.push(event);
    } else {
      const series = open.get(key);
      if (series) series.count += 1;
    }
  }
  return events;
}
