import { describe, expect, it } from "vitest";

import {
  canStartSync,
  shouldShowConnectAction,
  shouldShowDisconnectedPropertyState,
  shouldShowReconnectAction,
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
