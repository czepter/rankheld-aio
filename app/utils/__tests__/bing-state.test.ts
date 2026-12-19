import { describe, expect, it } from "vitest";
import type { BingStatus } from "~/composables/useBingStatus";
import {
  bingSourceInput,
  needsBingReconnect,
  showsSourceSwitch,
} from "../bing-state";

const status = (patch: Partial<BingStatus> = {}): BingStatus => ({
  configured: true,
  connected: true,
  site: { url: "https://x.de/", canSubmit: true },
  connection: { id: 1, accountEmail: "a@x.de" },
  gate: "ok",
  reauthRequiredAt: null,
  lastSyncAt: null,
  lastSyncStatus: "ok",
  datasets: [],
  dataThrough: {
    traffic: null,
    queries: null,
    pages: null,
    crawl: null,
    links: null,
  },
  ...patch,
});

describe("bing state for the data pages", () => {
  it("reads no status as no Bing", () => {
    expect(bingSourceInput(null)).toEqual({
      connected: false,
      gate: "missing",
    });
    expect(showsSourceSwitch(undefined)).toBe(false);
    expect(needsBingReconnect(null)).toBe(false);
  });

  it("passes connection and gate on", () => {
    expect(bingSourceInput(status())).toEqual({ connected: true, gate: "ok" });
    expect(bingSourceInput(status({ gate: "reauth" })).gate).toBe("reauth");
    expect(showsSourceSwitch(status())).toBe(true);
  });

  it("asks for a reconnect only while connected and expired", () => {
    expect(needsBingReconnect(status({ gate: "reauth" }))).toBe(true);
    expect(needsBingReconnect(status())).toBe(false);
    expect(
      needsBingReconnect(status({ connected: false, gate: "reauth" })),
    ).toBe(false);
  });
});
