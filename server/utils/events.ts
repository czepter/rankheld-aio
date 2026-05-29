import { Redis } from "ioredis";
import type { ProjectEvent } from "#shared/types/events";

const redis = new Redis(process.env.REDIS_URL || "redis://localhost:6379", {
  maxRetriesPerRequest: null,
});

/**
 * Publish an event to a project's event stream channel
 * Used by workers to send realtime progress updates to connected clients
 */
export async function publishProjectEvent(
  projectId: number,
  event: ProjectEvent,
): Promise<void> {
  const channel = `projects:${projectId}:events`;
  try {
    await redis.publish(channel, JSON.stringify(event));
  } catch (err) {
    console.error(`Failed to publish event to ${channel}:`, err);
  }
}

/**
 * Create a page discovery event
 */
export function createPageDiscoveryEvent(
  countDiscovered: number,
  countNew: number,
  countUpdated: number,
): ProjectEvent {
  return {
    type: "page-discovery",
    timestamp: new Date().toISOString(),
    metadata: {
      count_discovered: countDiscovered,
      count_new: countNew,
      count_updated: countUpdated,
    },
  };
}

/**
 * Create a CWV run event
 */
export function createCwvRunEvent(
  pageUrl: string,
  metrics: {
    LCP: number;
    FID: number;
    CLS: number;
    TTFB: number;
    SI: number;
  },
  scores: {
    performance: number;
    accessibility: number;
    best_practices: number;
    seo: number;
  },
): ProjectEvent {
  return {
    type: "cwv-run",
    timestamp: new Date().toISOString(),
    metadata: {
      page_url: pageUrl,
      metrics,
      scores,
    },
  };
}

/**
 * Create a progress event
 */
export function createProgressEvent(
  task: string,
  percentComplete: number,
  etaSeconds: number,
): ProjectEvent {
  return {
    type: "progress",
    timestamp: new Date().toISOString(),
    metadata: {
      task,
      percent_complete: percentComplete,
      eta_seconds: etaSeconds,
    },
  };
}

/**
 * Create an error event
 */
export function createErrorEvent(message: string): ProjectEvent {
  return {
    type: "error",
    timestamp: new Date().toISOString(),
    metadata: {
      message,
    },
  };
}

/**
 * Create a GSC backfill completion event
 */
export function createGscBackfillCompleteEvent(
  pageCount: number,
  totalRowsWritten: number,
  level: string,
): ProjectEvent {
  return {
    type: "gsc-backfill-complete",
    timestamp: new Date().toISOString(),
    metadata: {
      page_count: pageCount,
      total_rows_written: totalRowsWritten,
      level,
    },
  };
}

/**
 * Create a rendering detection progress event
 */
export function createRenderingDetectProgressEvent(
  url: string,
  index: number,
  total: number,
): ProjectEvent {
  return {
    type: "rendering-detect-progress",
    timestamp: new Date().toISOString(),
    metadata: {
      url,
      index,
      total,
    },
  };
}

/**
 * Create a rendering detection completion event
 */
export function createRenderingDetectCompleteEvent(
  detectedMode: "static" | "dynamic" | "auto",
  samplesAnalyzed: number,
): ProjectEvent {
  return {
    type: "rendering-detect-complete",
    timestamp: new Date().toISOString(),
    metadata: {
      detected_mode: detectedMode,
      samples_analyzed: samplesAnalyzed,
    },
  };
}

/**
 * Create a GSC rate limit error event
 */
export function createGscRateLimitErrorEvent(
  remaining: number,
  resetAt: number,
): ProjectEvent {
  return {
    type: "error",
    timestamp: new Date().toISOString(),
    metadata: {
      message: `GSC rate limit exceeded: ${remaining} tokens remaining, reset in ${resetAt - Math.floor(Date.now() / 1000)}s`,
      error_code: "GSC_RATE_LIMIT",
      remaining_tokens: remaining,
      reset_at: resetAt,
    },
  };
}

/**
 * Create a page status check progress event
 */
export function createPageStatusCheckProgressEvent(
  pageId: number,
  pageUrl: string,
  index: number,
  total: number,
): ProjectEvent {
  return {
    type: "page-status-check-progress",
    timestamp: new Date().toISOString(),
    metadata: {
      page_id: pageId,
      page_url: pageUrl,
      index,
      total,
    },
  };
}

/**
 * Create a page status check completion event
 */
export function createPageStatusCheckCompleteEvent(
  pageId: number,
  pageUrl: string,
  statusCode: number,
  finalUrl: string,
  renderingMode: "static" | "dynamic",
): ProjectEvent {
  return {
    type: "page-status-check-complete",
    timestamp: new Date().toISOString(),
    metadata: {
      page_id: pageId,
      page_url: pageUrl,
      status_code: statusCode,
      final_url: finalUrl,
      rendering_mode: renderingMode,
    },
  };
}
