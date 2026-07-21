export type EventType =
  | "page-discovery"
  | "cwv-run"
  | "progress"
  | "error"
  | "gsc-backfill-complete"
  | "gsc-incremental-complete"
  | "rendering-detect-progress"
  | "rendering-detect-complete"
  | "page-status-check-progress"
  | "page-status-check-complete"
  | "serp-measurement-complete";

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
    metrics: {
      LCP: number;
      FID: number;
      CLS: number;
      TTFB: number;
      SI: number;
    };
    scores: {
      performance: number;
      accessibility: number;
      best_practices: number;
      seo: number;
    };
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

export interface SerpMeasurementCompleteEvent {
  type: "serp-measurement-complete";
  timestamp: string;
  metadata: {
    serp_keyword_id: number;
    date: string;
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

export type ProjectEvent =
  | PageDiscoveryEvent
  | CwvRunEvent
  | ProgressEvent
  | ErrorEvent
  | GscBackfillCompleteEvent
  | GscIncrementalCompleteEvent
  | RenderingDetectProgressEvent
  | RenderingDetectCompleteEvent
  | PageStatusCheckProgressEvent
  | PageStatusCheckCompleteEvent
  | SerpMeasurementCompleteEvent;
