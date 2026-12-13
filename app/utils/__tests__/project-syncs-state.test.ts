import { describe, expect, it } from "vitest";

import {
  canStartSync,
  formatSyncDate,
  shouldShowConnectAction,
  shouldShowDisconnectedPropertyState,
  shouldShowReconnectAction,
  syncLevelChip,
  syncNavDot,
  storedDataRange,
} from "../project-syncs-state";
import { germanT } from "../../test/locale-t";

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
