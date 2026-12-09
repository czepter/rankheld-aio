import type { VitalsTransitionRow } from "#server/repositories/cwv-run.repo";
import type { PageIdentityRow } from "#server/repositories/page.repo";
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
