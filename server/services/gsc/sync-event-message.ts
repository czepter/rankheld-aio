import type { SyncEventMessage } from "#shared/types/sync-events";

const QUEUED_CODES = {
  "gsc-incremental queued": "incremental_queued",
  "gsc-backfill queued": "backfill_queued",
} as const;

/**
 * The code of a stored sync event, read from its `type` and `metadata`, so
 * rows written before the codes have one too. Null when the row does not hold
 * what the code needs; its stored text is shown then.
 */
export function syncEventMessage(row: {
  type: string;
  title: string;
  metadata: unknown;
}): SyncEventMessage | null {
  if (row.type === "progress") {
    const code = QUEUED_CODES[row.title as keyof typeof QUEUED_CODES];
    return code ? { code } : null;
  }

  if (!row.metadata || typeof row.metadata !== "object") return null;
  const metadata = row.metadata as Record<string, unknown>;
  const count = (key: string) => {
    const value = metadata[key];
    return typeof value === "number" ? value : null;
  };

  switch (row.type) {
    case "gsc-backfill-complete": {
      const rows = count("total_rows_written");
      const { level } = metadata;
      return rows === null || typeof level !== "string"
        ? null
        : { code: "backfill_done", params: { level, rows } };
    }
    case "gsc-incremental-complete": {
      const rows = count("rows_written");
      return rows === null
        ? null
        : { code: "incremental_done", params: { rows } };
    }
    case "ga-backfill-complete":
    case "ga-incremental-complete": {
      const days = count("daily_rows");
      const landingPageRows = count("landing_page_rows");
      if (days === null || landingPageRows === null) return null;
      return {
        code:
          row.type === "ga-backfill-complete"
            ? "analytics_backfill_done"
            : "analytics_sync_done",
        params: { days, landingPageRows },
      };
    }
    case "bing-sync-complete":
    case "bing-sync-failed": {
      const datasets = metadata.datasets;
      if (!datasets || typeof datasets !== "object") return null;
      let rows = 0;
      let failedDatasets = 0;
      for (const value of Object.values(datasets as Record<string, unknown>)) {
        if (!value || typeof value !== "object") continue;
        const entry = value as { status?: unknown; rows?: unknown };
        if (typeof entry.rows === "number") rows += entry.rows;
        if (entry.status === "failed") failedDatasets += 1;
      }
      return {
        code:
          row.type === "bing-sync-complete"
            ? "bing_sync_done"
            : "bing_sync_failed",
        params: { rows, failedDatasets },
      };
    }
    case "error": {
      const { message } = metadata;
      return {
        code: "sync_error",
        params: { message: typeof message === "string" ? message : null },
      };
    }
    default:
      return null;
  }
}
