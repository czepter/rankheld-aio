/**
 * What a sync log entry says, as a code with its parameters. The UI words it
 * (`searchConsole.sync.event.*`); the stored `title` and `detail` of the row
 * stay what MCP returns and what the UI shows for a row without a code.
 */
export type SyncEventMessage =
  | { code: "backfill_queued" | "incremental_queued" }
  | { code: "backfill_done"; params: { level: string; rows: number } }
  | { code: "incremental_done"; params: { rows: number } }
  | {
      code: "analytics_backfill_done" | "analytics_sync_done";
      params: { days: number; landingPageRows: number };
    }
  | {
      code: "bing_sync_done" | "bing_sync_failed";
      params: { rows: number; failedDatasets: number };
    }
  | { code: "sync_error"; params: { message: string | null } };
