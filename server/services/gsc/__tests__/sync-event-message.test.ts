import { describe, expect, it } from "vitest";

import { syncEventMessage } from "#server/services/gsc/sync-event-message";

const row = (type: string, metadata: unknown, title = "stored") => ({
  type,
  title,
  metadata,
});

describe("syncEventMessage", () => {
  it("codes the queued rows by their stored task", () => {
    expect(
      syncEventMessage(row("progress", null, "gsc-backfill queued")),
    ).toEqual({ code: "backfill_queued" });
    expect(
      syncEventMessage(row("progress", null, "gsc-incremental queued")),
    ).toEqual({ code: "incremental_queued" });
    expect(
      syncEventMessage(row("progress", null, "gsc-backfill daily")),
    ).toBeNull();
  });

  it("takes the parameters of a completed sync from the metadata", () => {
    expect(
      syncEventMessage(
        row("gsc-backfill-complete", {
          level: "daily_query",
          total_rows_written: 1234,
        }),
      ),
    ).toEqual({
      code: "backfill_done",
      params: { level: "daily_query", rows: 1234 },
    });
    expect(
      syncEventMessage(row("gsc-incremental-complete", { rows_written: 0 })),
    ).toEqual({ code: "incremental_done", params: { rows: 0 } });
    const counts = { daily_rows: 30, landing_page_rows: 200 };
    const params = { days: 30, landingPageRows: 200 };
    expect(syncEventMessage(row("ga-backfill-complete", counts))).toEqual({
      code: "analytics_backfill_done",
      params,
    });
    expect(syncEventMessage(row("ga-incremental-complete", counts))).toEqual({
      code: "analytics_sync_done",
      params,
    });
  });

  it("sums the rows of a Bing sync and counts its failed datasets", () => {
    const datasets = {
      traffic: { status: "ok", rows: 100 },
      queries: { status: "ok", rows: 40 },
      crawl: { status: "failed", rows: 0 },
    };
    expect(
      syncEventMessage(row("bing-sync-complete", { kind: "manual", datasets })),
    ).toEqual({
      code: "bing_sync_done",
      params: { rows: 140, failedDatasets: 1 },
    });
    expect(
      syncEventMessage(
        row("bing-sync-failed", {
          kind: "scheduled",
          datasets: { traffic: { status: "failed", rows: 0 } },
        }),
      ),
    ).toEqual({
      code: "bing_sync_failed",
      params: { rows: 0, failedDatasets: 1 },
    });
  });

  it("keeps the message of an error", () => {
    expect(
      syncEventMessage(row("error", { message: "Backfill failed: x" })),
    ).toEqual({
      code: "sync_error",
      params: { message: "Backfill failed: x" },
    });
    expect(syncEventMessage(row("error", {}))).toEqual({
      code: "sync_error",
      params: { message: null },
    });
  });

  it.each([
    ["gsc-backfill-complete", null],
    ["gsc-backfill-complete", { total_rows_written: 1 }],
    ["gsc-incremental-complete", {}],
    ["ga-backfill-complete", { daily_rows: 1 }],
    ["bing-sync-complete", null],
    ["bing-sync-failed", { kind: "manual" }],
    ["error", null],
    ["page-discovery", { count_new: 1 }],
  ])("has no code for %s with %o", (type, metadata) => {
    expect(syncEventMessage(row(type, metadata))).toBeNull();
  });
});
