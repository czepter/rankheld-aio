import { Redis } from "ioredis";
import type { ProjectEvent } from "#shared/types/events";
import { db } from "#server/db";
import { syncEvents } from "#server/db/schema.postgres";

const redis = new Redis(process.env.REDIS_URL || "redis://localhost:6379", {
  maxRetriesPerRequest: null,
});

export type PublishProjectEventOptions = {
  projectGscPropertyId?: number;
  syncJobId?: number;
  persist?: boolean;
};

function formatEventNumber(value: number) {
  return new Intl.NumberFormat("de-DE").format(value);
}

function mapProjectEventToLog(event: ProjectEvent) {
  if (event.type === "progress") {
    const task = String(event.metadata.task ?? "Sync");
    const percent = Math.round(Number(event.metadata.percent_complete ?? 0));
    return {
      title: task,
      detail: `${percent} %`,
    };
  }

  if (event.type === "gsc-backfill-complete") {
    const level = String(event.metadata.level ?? "GSC");
    const rows = Number(event.metadata.total_rows_written ?? 0);
    return {
      title: `Backfill ${level} abgeschlossen`,
      detail: `${formatEventNumber(rows)} Zeilen`,
    };
  }

  if (event.type === "gsc-incremental-complete") {
    const rows = Number(event.metadata.rows_written ?? 0);
    return {
      title: "GSC Incremental Sync abgeschlossen",
      detail: `${formatEventNumber(rows)} Zeilen`,
    };
  }

  if (event.type === "error") {
    return {
      title: "Fehler",
      detail: String(event.metadata.message ?? "Unbekannter Fehler"),
    };
  }

  if (event.type === "serp-measurement-complete") {
    return {
      title: "SERP-Messung abgeschlossen",
      detail: `Keyword-Einheit ${event.metadata.serp_keyword_id}`,
    };
  }

  return {
    title: event.type,
    detail: event.metadata ? JSON.stringify(event.metadata) : null,
  };
}

export async function recordProjectSyncEvent(
  projectId: number,
  event: ProjectEvent,
  options: Omit<PublishProjectEventOptions, "persist"> = {},
) {
  const log = mapProjectEventToLog(event);
  const rows = await db
    .insert(syncEvents)
    .values({
      projectId,
      projectGscPropertyId: options.projectGscPropertyId,
      syncJobId: options.syncJobId,
      type: event.type,
      title: log.title,
      detail: log.detail,
      metadata: event.metadata,
      createdAt: new Date(event.timestamp),
    })
    .returning();

  return rows[0];
}

/**
 * Publish an event to a project's event stream channel
 * Used by workers to send realtime progress updates to connected clients
 */
export async function publishProjectEvent(
  projectId: number,
  event: ProjectEvent,
  options: PublishProjectEventOptions = {},
): Promise<void> {
  const channel = `projects:${projectId}:events`;
  if (options.persist !== false) {
    try {
      await recordProjectSyncEvent(projectId, event, options);
    } catch (err) {
      console.error(`Failed to persist event for ${channel}:`, err);
    }
  }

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
  level?: string,
): ProjectEvent {
  return {
    type: "progress",
    timestamp: new Date().toISOString(),
    metadata: {
      task,
      percent_complete: percentComplete,
      eta_seconds: etaSeconds,
      ...(level ? { level } : {}),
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
 * Create a SERP measurement completion event
 */
export function createSerpMeasurementCompleteEvent(
  serpKeywordId: number,
  date: string,
): ProjectEvent {
  return {
    type: "serp-measurement-complete",
    timestamp: new Date().toISOString(),
    metadata: {
      serp_keyword_id: serpKeywordId,
      date,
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
  statusCode: number | null,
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
