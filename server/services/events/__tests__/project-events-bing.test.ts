import { beforeEach, describe, expect, it, vi } from "vitest";

const insertEvent = vi.hoisted(() => vi.fn());
vi.mock("#server/repositories/sync-event.repo", () => ({ insertEvent }));
vi.mock("#server/infra/redis", () => ({ getRedis: vi.fn() }));
vi.mock("#server/infra/logger", () => {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return { componentLogger: () => log };
});

const { createBingSyncEvent, recordProjectSyncEvent } =
  await import("../project-events");

const datasets = {
  traffic: { status: "ok" as const, rows: 1200 },
  queries: { status: "ok" as const, rows: 300 },
  crawl: { status: "failed" as const, rows: 0 },
};

describe("Bing sync events", () => {
  beforeEach(() => vi.clearAllMocks());

  it("builds a typed event with the kind, the site and the per-dataset outcome", () => {
    const event = createBingSyncEvent("complete", {
      kind: "scheduled",
      siteId: 5,
      datasets,
    });

    expect(event.type).toBe("bing-sync-complete");
    expect(event.metadata).toEqual({ kind: "scheduled", site_id: 5, datasets });
    expect(
      createBingSyncEvent("failed", { kind: "manual", siteId: 5, datasets })
        .type,
    ).toBe("bing-sync-failed");
  });

  it("stores a German title and the summed rows for a finished sync", async () => {
    const event = createBingSyncEvent("complete", {
      kind: "manual",
      siteId: 5,
      datasets,
    });

    await recordProjectSyncEvent(9, event);

    expect(insertEvent.mock.calls[0]![0]).toMatchObject({
      projectId: 9,
      type: "bing-sync-complete",
      title: "Bing-Abgleich abgeschlossen",
      detail: "1.500 Zeilen, 1 Datensätze fehlgeschlagen",
    });
  });

  it("says plainly that nothing was synced", async () => {
    const event = createBingSyncEvent("failed", {
      kind: "connect",
      siteId: 5,
      datasets: {
        traffic: { status: "failed", rows: 0 },
        queries: { status: "failed", rows: 0 },
      },
    });

    await recordProjectSyncEvent(9, event);

    expect(insertEvent.mock.calls[0]![0]).toMatchObject({
      type: "bing-sync-failed",
      title: "Bing-Abgleich fehlgeschlagen",
      detail: "2 von 2 Datensätzen",
    });
  });
});
