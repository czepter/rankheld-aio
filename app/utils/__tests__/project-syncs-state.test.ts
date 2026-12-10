import { describe, expect, it } from "vitest";

import {
  canStartSync,
  formatSyncDate,
  shouldShowConnectAction,
  shouldShowDisconnectedPropertyState,
  shouldShowReconnectAction,
  syncLevelChip,
  syncNavDot,
} from "../project-syncs-state";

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
    expect(syncLevelChip("completed", 100)).toEqual({
      tone: "ok",
      label: "fertig",
    });
    expect(syncLevelChip("running", 41.6)).toEqual({
      tone: "blue",
      label: "läuft · 42 %",
    });
    expect(syncLevelChip("queued", null).label).toBe("wartet");
    expect(syncLevelChip("not-started", null).tone).toBe("neutral");
    expect(syncLevelChip("failed", null).tone).toBe("bad");
  });

  it("shows the navigation dot only for a connected property", () => {
    expect(syncNavDot(null)).toBeNull();
    expect(syncNavDot({ reauthRequiredAt: null })).toBe("ok");
    expect(syncNavDot({ reauthRequiredAt: "2026-07-01T00:00:00Z" })).toBe(
      "warn",
    );
  });
});
