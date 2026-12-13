import { describe, expect, it } from "vitest";

import {
  canStartSync,
  formatSyncDate,
  shouldShowConnectAction,
  shouldShowDisconnectedPropertyState,
  shouldShowReconnectAction,
  syncEventText,
  syncLevelChip,
  syncLevelName,
  syncNavDot,
  storedDataRange,
} from "../project-syncs-state";
import { englishT, germanT } from "../../test/locale-t";
import type { SyncEventMessage } from "../../../shared/types/sync-events";

describe("project syncs state", () => {
  it("does not show disconnected actions or empty state while overview is loading", () => {
    const property = null;

    expect(shouldShowConnectAction(true, property)).toBe(false);
    expect(shouldShowReconnectAction(true, property)).toBe(false);
    expect(canStartSync(true, property)).toBe(false);
    expect(shouldShowDisconnectedPropertyState(true, property)).toBe(false);
  });

  it("shows disconnected state only after loading finishes without a property", () => {
    const property = null;

    expect(shouldShowConnectAction(false, property)).toBe(true);
    expect(shouldShowReconnectAction(false, property)).toBe(false);
    expect(canStartSync(false, property)).toBe(false);
    expect(shouldShowDisconnectedPropertyState(false, property)).toBe(true);
  });

  it("claims nothing about the property after a failed request", () => {
    expect(shouldShowConnectAction(false, null, true)).toBe(false);
    expect(shouldShowDisconnectedPropertyState(false, null, true)).toBe(false);
    expect(shouldShowReconnectAction(false, null)).toBe(false);
    expect(canStartSync(false, null)).toBe(false);
  });

  it("enables sync actions when a property is loaded", () => {
    const property = { id: 1 };

    expect(shouldShowConnectAction(false, property)).toBe(false);
    expect(shouldShowReconnectAction(false, property)).toBe(true);
    expect(canStartSync(false, property)).toBe(true);
    expect(shouldShowDisconnectedPropertyState(false, property)).toBe(false);
  });
});

describe("project syncs display helpers", () => {
  it("formats dates as dd.mm.yyyy", () => {
    expect(formatSyncDate("2026-07-04")).toBe("04.07.2026");
    expect(formatSyncDate("2026-07-04T10:00:00.000Z")).toBe("04.07.2026");
    expect(formatSyncDate(null)).toBe("-");
  });

  it("words the level chips", () => {
    expect(syncLevelChip("completed", 100, germanT)).toEqual({
      tone: "ok",
      label: "fertig",
    });
    expect(syncLevelChip("running", 41.6, germanT)).toEqual({
      tone: "blue",
      label: "läuft · 42 %",
    });
    expect(syncLevelChip("queued", null, germanT).label).toBe("wartet");
    expect(syncLevelChip("not-started", null, germanT).tone).toBe("neutral");
    expect(syncLevelChip("failed", null, germanT).tone).toBe("bad");
  });

  it("shows the navigation dot only for a connected property", () => {
    expect(syncNavDot(null)).toBeNull();
    expect(syncNavDot({ reauthRequiredAt: null })).toBe("ok");
    expect(syncNavDot({ reauthRequiredAt: "2026-07-01T00:00:00Z" })).toBe(
      "warn",
    );
  });
});

describe("storedDataRange", () => {
  it("spans all levels, also past the configured import window", () => {
    expect(
      storedDataRange(
        [
          { firstDate: "2025-02-11", lastDate: "2026-12-10" },
          { firstDate: "2025-03-01", lastDate: "2026-12-09" },
          { firstDate: null, lastDate: null },
        ],
        germanT,
      ),
    ).toEqual({
      firstDate: "2025-02-11",
      lastDate: "2026-12-10",
      length: "22 Monate",
    });
  });

  it("counts a short span in days", () => {
    expect(
      storedDataRange(
        [{ firstDate: "2026-12-01", lastDate: "2026-12-01" }],
        germanT,
      ),
    ).toMatchObject({ length: "1 Tag" });
    expect(
      storedDataRange(
        [{ firstDate: "2026-12-01", lastDate: "2026-12-10" }],
        germanT,
      ),
    ).toMatchObject({ length: "10 Tage" });
  });

  it("is null before anything is stored", () => {
    expect(
      storedDataRange([{ firstDate: null, lastDate: null }], germanT),
    ).toBeNull();
  });
});

describe("data level names", () => {
  it.each([
    ["daily", "Täglich", "Daily"],
    ["daily_query", "Suchanfragen", "Queries"],
    ["daily_page", "Seiten", "Pages"],
    ["daily_query_page", "Suchanfragen + Seiten", "Queries + pages"],
    ["daily_country", "Länder", "Countries"],
    ["daily_query_country", "Suchanfragen + Länder", "Queries + countries"],
    ["daily_page_country", "Seiten + Länder", "Pages + countries"],
  ])("names %s in both languages", (level, german, english) => {
    expect(syncLevelName(level, germanT)).toBe(german);
    expect(syncLevelName(level, englishT)).toBe(english);
  });
});

describe("sync log entry texts", () => {
  const stored = { title: "Gespeicherter Titel", detail: "gespeichert" };
  const text = (message: SyncEventMessage) => [
    syncEventText({ ...stored, message }, germanT, "de"),
    syncEventText({ ...stored, message }, englishT, "en"),
  ];

  it.each<[SyncEventMessage, [string, string | null], [string, string | null]]>(
    [
      [
        { code: "backfill_queued" },
        ["Backfill eingereiht", null],
        ["Backfill queued", null],
      ],
      [
        { code: "incremental_queued" },
        ["GSC Incremental Sync eingereiht", null],
        ["GSC incremental sync queued", null],
      ],
      [
        { code: "backfill_done", params: { level: "daily_page", rows: 12345 } },
        ["Backfill daily_page abgeschlossen", "12.345 Zeilen"],
        ["Backfill daily_page completed", "12,345 rows"],
      ],
      [
        { code: "incremental_done", params: { rows: 1 } },
        ["GSC Incremental Sync abgeschlossen", "1 Zeilen"],
        ["GSC incremental sync completed", "1 row"],
      ],
      [
        {
          code: "analytics_backfill_done",
          params: { days: 480, landingPageRows: 12000 },
        },
        [
          "Analytics Backfill abgeschlossen",
          "480 Tage, 12.000 Landingpage-Zeilen",
        ],
        ["Analytics backfill completed", "480 days, 12,000 landing page rows"],
      ],
      [
        {
          code: "analytics_sync_done",
          params: { days: 1, landingPageRows: 0 },
        },
        ["Analytics Sync abgeschlossen", "1 Tage, 0 Landingpage-Zeilen"],
        ["Analytics sync completed", "1 day, 0 landing page rows"],
      ],
      [
        {
          code: "sync_error",
          params: { message: "GSC error (QUERY_ERROR): x" },
        },
        ["Fehler", "GSC error (QUERY_ERROR): x"],
        ["Error", "GSC error (QUERY_ERROR): x"],
      ],
      [
        { code: "sync_error", params: { message: null } },
        ["Fehler", "Unbekannter Fehler"],
        ["Error", "Unknown error"],
      ],
    ],
  )("words %o", (message, german, english) => {
    const [de, en] = text(message);
    expect([de!.title, de!.detail]).toEqual(german);
    expect([en!.title, en!.detail]).toEqual(english);
  });

  it("shows the stored text of a row without a code", () => {
    expect(syncEventText({ ...stored, message: null }, englishT, "en")).toEqual(
      stored,
    );
  });
});
