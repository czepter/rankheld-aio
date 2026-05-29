export type EventType =
  | "page-discovery"
  | "cwv-run"
  | "progress"
  | "error";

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
  };
}

export interface ErrorEvent {
  type: "error";
  timestamp: string;
  metadata: {
    message: string;
  };
}

export type ProjectEvent =
  | PageDiscoveryEvent
  | CwvRunEvent
  | ProgressEvent
  | ErrorEvent;
