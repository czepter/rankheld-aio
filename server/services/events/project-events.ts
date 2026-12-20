import { getRedis } from "#server/infra/redis";
import * as syncEventRepo from "#server/repositories/sync-event.repo";

import type { ProjectEvent } from "#shared/types/events";
import type { GscLevel } from "#shared/types/gsc";
import { componentLogger } from "#server/infra/logger";

const log = componentLogger("projectEvents");

export type PublishProjectEventOptions = {
  projectGscPropertyId?: number;
  syncJobId?: number;
  persist?: boolean;
};

function formatEventNumber(value: number) {
  return new Intl.NumberFormat("de-DE").format(value);
}

/* German names of the data levels, the same words as the app's
 * `searchConsole.sync.levelName` so a stored row reads like the page. */
const LEVEL_NAME_DE: Record<GscLevel, string> = {
  daily: "Täglich",
  daily_query: "Suchanfragen",
  daily_page: "Seiten",
  daily_query_page: "Suchanfragen + Seiten",
  daily_country: "Länder",
  daily_query_country: "Suchanfragen + Länder",
  daily_page_country: "Seiten + Länder",
};

function levelNameDe(level: string) {
  return LEVEL_NAME_DE[level as GscLevel] ?? level;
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
    const level = levelNameDe(String(event.metadata.level ?? "GSC"));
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

  if (event.type === "ga-backfill-complete") {
    return {
      title: "Analytics Backfill abgeschlossen",
      detail: `${formatEventNumber(Number(event.metadata.daily_rows ?? 0))} Tage, ${formatEventNumber(Number(event.metadata.landing_page_rows ?? 0))} Landingpage-Zeilen`,
    };
  }

  if (event.type === "ga-incremental-complete") {
    return {
      title: "Analytics Sync abgeschlossen",
      detail: `${formatEventNumber(Number(event.metadata.daily_rows ?? 0))} Tage, ${formatEventNumber(Number(event.metadata.landing_page_rows ?? 0))} Landingpage-Zeilen`,
    };
  }

  if (
    event.type === "bing-sync-complete" ||
    event.type === "bing-sync-failed"
  ) {
    const datasets = Object.values(event.metadata.datasets);
    const rows = datasets.reduce((sum, entry) => sum + entry.rows, 0);
    const failed = datasets.filter((entry) => entry.status === "failed").length;
    if (event.type === "bing-sync-failed") {
      return {
        title: "Bing-Abgleich fehlgeschlagen",
        detail: `${formatEventNumber(failed)} von ${formatEventNumber(datasets.length)} Datensätzen`,
      };
    }
    return {
      title: "Bing-Abgleich abgeschlossen",
      detail:
        failed > 0
          ? `${formatEventNumber(rows)} Zeilen, ${formatEventNumber(failed)} Datensätze fehlgeschlagen`
          : `${formatEventNumber(rows)} Zeilen`,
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

  if (event.type === "serp-measurement-partial") {
    return {
      title: "SERP-Messung unvollständig",
      detail: `Keyword-Einheit ${event.metadata.serp_keyword_id}: bis Position ${event.metadata.depth_fetched} von ${event.metadata.depth_requested}`,
    };
  }

  if (event.type === "serp-measurement-failed") {
    return {
      title: "SERP-Messung fehlgeschlagen",
      detail: `Keyword-Einheit ${event.metadata.serp_keyword_id}: ${event.metadata.error_code ?? event.metadata.status}`,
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

  return syncEventRepo.insertEvent({
    projectId,
    projectGscPropertyId: options.projectGscPropertyId,
    syncJobId: options.syncJobId,
    type: event.type,
    title: log.title,
    detail: log.detail,
    metadata: event.metadata,
    createdAt: new Date(event.timestamp),
  });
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
      log.error(
        { err, channel, projectId },
        "failed to persist a project event",
      );
    }
  }

  try {
    await getRedis().publish(channel, JSON.stringify(event));
  } catch (err) {
    log.error({ err, channel, projectId }, "failed to publish a project event");
  }
}

/**
 * Tells the open event streams of a project that a person lost access: the
 * stream of that person closes itself, every other stream ignores the message
 * and never forwards it. Not a `ProjectEvent`, not stored.
 */
export const MEMBERSHIP_REVOKED = "membership-revoked";

export async function publishMembershipRevoked(
  projectId: number,
  userId: string,
): Promise<void> {
  const channel = `projects:${projectId}:events`;
  try {
    await getRedis().publish(
      channel,
      JSON.stringify({ type: MEMBERSHIP_REVOKED, userId }),
    );
  } catch (err) {
    log.error(
      { err, channel, projectId },
      "failed to publish a membership revocation",
    );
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
  device: "mobile" | "desktop" = "mobile",
): ProjectEvent {
  return {
    type: "cwv-run",
    timestamp: new Date().toISOString(),
    metadata: {
      page_url: pageUrl,
      device,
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

/** Create a Google Analytics sync completion event. */
export function createGaSyncCompleteEvent(
  kind: "backfill" | "incremental",
  counts: {
    dailyRows: number;
    landingPageRows: number;
    windows: number;
    propertyId: number;
  },
): ProjectEvent {
  return {
    type:
      kind === "backfill" ? "ga-backfill-complete" : "ga-incremental-complete",
    timestamp: new Date().toISOString(),
    metadata: {
      daily_rows: counts.dailyRows,
      landing_page_rows: counts.landingPageRows,
      windows: counts.windows,
      property_id: counts.propertyId,
    },
  };
}

/** Create a Bing Webmaster sync event; `failed` when nothing could be synced. */
export function createBingSyncEvent(
  outcome: "complete" | "failed",
  input: {
    kind: "scheduled" | "connect" | "manual";
    siteId: number;
    datasets: Record<
      string,
      { status: "ok" | "failed" | "skipped"; rows: number }
    >;
  },
): ProjectEvent {
  return {
    type: outcome === "complete" ? "bing-sync-complete" : "bing-sync-failed",
    timestamp: new Date().toISOString(),
    metadata: {
      kind: input.kind,
      datasets: input.datasets,
      site_id: input.siteId,
    },
  };
}

/**
 * Create a SERP measurement completion event
 */
export function createSerpMeasurementCompleteEvent(
  serpKeywordId: number,
  date: string,
  diagnostics?: { depthFetched: number },
): ProjectEvent {
  return {
    type: "serp-measurement-complete",
    timestamp: new Date().toISOString(),
    metadata: {
      serp_keyword_id: serpKeywordId,
      date,
      ...(diagnostics
        ? { status: "ok" as const, depth_fetched: diagnostics.depthFetched }
        : {}),
    },
  };
}

type SerpMeasurementProblem = {
  serpKeywordId: number;
  date: string;
  depthFetched: number;
  depthRequested: number;
  failedPages: number[];
  errorCode: string | null;
};

/** A measurement that reached only part of the requested depth. */
export function createSerpMeasurementPartialEvent(
  input: SerpMeasurementProblem,
): ProjectEvent {
  return {
    type: "serp-measurement-partial",
    timestamp: new Date().toISOString(),
    metadata: {
      serp_keyword_id: input.serpKeywordId,
      date: input.date,
      status: "partial",
      depth_fetched: input.depthFetched,
      depth_requested: input.depthRequested,
      failed_pages: input.failedPages,
      error_code: input.errorCode,
    },
  };
}

/** A measurement without a usable result (failed, or empty despite HTTP 200). */
export function createSerpMeasurementFailedEvent(
  input: SerpMeasurementProblem & { status: "failed" | "empty" },
): ProjectEvent {
  return {
    type: "serp-measurement-failed",
    timestamp: new Date().toISOString(),
    metadata: {
      serp_keyword_id: input.serpKeywordId,
      date: input.date,
      status: input.status,
      depth_fetched: input.depthFetched,
      depth_requested: input.depthRequested,
      failed_pages: input.failedPages,
      error_code: input.errorCode,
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
