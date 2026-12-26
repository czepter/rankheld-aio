import type { AuditRecentUrl, AuditRunStatus, AuditStopReason } from "./audit";

export type EventType =
  | "page-discovery"
  | "cwv-run"
  | "cwv-scheduled-complete"
  | "progress"
  | "error"
  | "gsc-backfill-complete"
  | "gsc-incremental-complete"
  | "ga-backfill-complete"
  | "ga-incremental-complete"
  | "bing-sync-complete"
  | "bing-sync-failed"
  | "rendering-detect-progress"
  | "rendering-detect-complete"
  | "page-status-check-progress"
  | "page-status-check-complete"
  | "serp-measurement-complete"
  | "serp-measurement-partial"
  | "serp-measurement-failed"
  | "serp-preview"
  | "audit-run-progress"
  | "audit-run-finished"
  | "keyword-metrics-refresh"
  | "audit-lighthouse-progress";

export interface PageDiscoveryEvent {
  type: "page-discovery";
  timestamp: string;
  metadata: {
    count_discovered: number;
    count_new: number;
    count_updated: number;
  };
}

export interface CwvRunEvent {
  type: "cwv-run";
  timestamp: string;
  metadata: {
    page_url: string;
    device: "mobile" | "desktop";
    /** Carries no INP: a lab run has none (see LighthouseMetrics). */
    metrics:
      | {
          LCP: number;
          FID: number;
          CLS: number;
          TTFB: number;
          SI: number;
        }
      | {
          lcp: number | null;
          fid: number | null;
          cls: number | null;
          ttfb: number | null;
          fcp: number | null;
          si: number | null;
          tbt: number | null;
          tti: number | null;
        };
    scores: {
      performance: number | null;
      accessibility: number | null;
      best_practices: number | null;
      seo: number | null;
      pwa?: number | null;
    };
  };
}

export interface CwvScheduledCompleteEvent {
  type: "cwv-scheduled-complete";
  timestamp: string;
  metadata: {
    pages_sampled: number;
    avg_performance_score: number | null;
  };
}

export interface ProgressEvent {
  type: "progress";
  timestamp: string;
  metadata: {
    task: string;
    percent_complete: number;
    eta_seconds: number;
    level?: string;
  };
}

export interface ErrorEvent {
  type: "error";
  timestamp: string;
  metadata: {
    message: string;
  };
}

export interface GscBackfillCompleteEvent {
  type: "gsc-backfill-complete";
  timestamp: string;
  metadata: {
    page_count: number;
    total_rows_written: number;
    level: string;
  };
}

export interface GscIncrementalCompleteEvent {
  type: "gsc-incremental-complete";
  timestamp: string;
  metadata: {
    rows_written: number;
    property_id: number;
  };
}

export interface GaSyncCompleteEvent {
  type: "ga-backfill-complete" | "ga-incremental-complete";
  timestamp: string;
  metadata: {
    daily_rows: number;
    landing_page_rows: number;
    property_id: number;
    windows: number;
  };
}

export type BingSyncEventDataset = {
  status: "ok" | "failed" | "skipped";
  rows: number;
};

export interface BingSyncEvent {
  type: "bing-sync-complete" | "bing-sync-failed";
  timestamp: string;
  metadata: {
    kind: "scheduled" | "connect" | "manual";
    datasets: Record<string, BingSyncEventDataset>;
    site_id: number;
  };
}

export interface SerpMeasurementCompleteEvent {
  type: "serp-measurement-complete";
  timestamp: string;
  metadata: {
    serp_keyword_id: number;
    date: string;
    /** Always "ok" when present; absent on events from before diagnostics. */
    status?: "ok";
    depth_fetched?: number;
  };
}

/** Fetched, but not to the requested depth: a missed hit means "unknown". */
export interface SerpMeasurementPartialEvent {
  type: "serp-measurement-partial";
  timestamp: string;
  metadata: {
    serp_keyword_id: number;
    date: string;
    status: "partial";
    depth_fetched: number;
    depth_requested: number;
    failed_pages: number[];
    error_code: string | null;
  };
}

/** No usable result (failed or empty); says nothing about the ranking. */
export interface SerpMeasurementFailedEvent {
  type: "serp-measurement-failed";
  timestamp: string;
  metadata: {
    serp_keyword_id: number;
    date: string;
    status: "failed" | "empty";
    depth_fetched: number;
    depth_requested: number;
    failed_pages: number[];
    error_code: string | null;
  };
}

export interface RenderingDetectProgressEvent {
  type: "rendering-detect-progress";
  timestamp: string;
  metadata: {
    url: string;
    index: number;
    total: number;
  };
}

export interface RenderingDetectCompleteEvent {
  type: "rendering-detect-complete";
  timestamp: string;
  metadata: {
    detected_mode: "static" | "dynamic" | "auto";
    samples_analyzed: number;
  };
}

export interface PageStatusCheckProgressEvent {
  type: "page-status-check-progress";
  timestamp: string;
  metadata: {
    page_id: number;
    page_url: string;
    index: number;
    total: number;
  };
}

export interface PageStatusCheckCompleteEvent {
  type: "page-status-check-complete";
  timestamp: string;
  metadata: {
    page_id: number;
    page_url: string;
    status_code: number | null;
    final_url: string;
    rendering_mode: "static" | "dynamic";
  };
}

export interface AuditRunProgressEvent {
  type: "audit-run-progress";
  timestamp: string;
  metadata: {
    run_cuid: string;
    status: AuditRunStatus;
    pages_crawled: number;
    pages_queued: number;
    max_pages: number;
    /** The last ten, oldest first. */
    recent_urls: AuditRecentUrl[];
  };
}

export interface AuditRunFinishedEvent {
  type: "audit-run-finished";
  timestamp: string;
  metadata: {
    run_cuid: string;
    status: AuditRunStatus;
    stop_reason: AuditStopReason | null;
    pages_crawled: number;
  };
}

/** Progress of a metric refresh of saved or tracked keywords (RANKH-50). */
export interface KeywordMetricsRefreshEvent {
  type: "keyword-metrics-refresh";
  timestamp: string;
  metadata: {
    run_cuid: string;
    status: "queued" | "running" | "completed" | "failed";
    done: number;
    total: number;
    failed: number;
  };
}

/**
 * A stored read of an on-demand result page preview (RANKH-51), sent on every
 * stored read so an open panel can say "1 von 3 Abrufen da". Not persisted in
 * the sync log.
 */
export interface SerpPreviewEvent {
  type: "serp-preview";
  timestamp: string;
  metadata: {
    previewCuid: string;
    state: "pending" | "done" | "partial" | "failed";
    readsOk: number;
    readsFailed: number;
    readsRequested: number;
  };
}

/** Lighthouse measurements of an audit run, after one more has ended. */
export interface AuditLighthouseProgressEvent {
  type: "audit-lighthouse-progress";
  timestamp: string;
  metadata: {
    run_cuid: string;
    pending: number;
    done: number;
    failed: number;
  };
}

export type ProjectEvent =
  | PageDiscoveryEvent
  | CwvRunEvent
  | CwvScheduledCompleteEvent
  | ProgressEvent
  | ErrorEvent
  | GscBackfillCompleteEvent
  | GscIncrementalCompleteEvent
  | GaSyncCompleteEvent
  | BingSyncEvent
  | RenderingDetectProgressEvent
  | RenderingDetectCompleteEvent
  | PageStatusCheckProgressEvent
  | PageStatusCheckCompleteEvent
  | SerpMeasurementCompleteEvent
  | SerpMeasurementPartialEvent
  | SerpMeasurementFailedEvent
  | SerpPreviewEvent
  | AuditRunProgressEvent
  | AuditRunFinishedEvent
  | KeywordMetricsRefreshEvent
  | AuditLighthouseProgressEvent;
