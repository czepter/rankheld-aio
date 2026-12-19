import { describe, expect, it } from "vitest";

import {
  bingActions,
  bingNavDot,
  bingState,
  isBingConnected,
  searchPerformanceDot,
  type BingStatus,
} from "./useBingStatus";

const status = (patch: Partial<BingStatus> = {}): BingStatus => ({
  configured: true,
  connected: true,
  site: { url: "https://www.beispiel.de/", canSubmit: true },
  connection: { id: 1, accountEmail: "inhaber@beispiel.de" },
  gate: "ok",
  reauthRequiredAt: null,
  lastSyncAt: "2026-12-19T03:55:00.000Z",
  lastSyncStatus: "ok",
  datasets: [],
  dataThrough: {
    traffic: "2026-12-17",
    queries: null,
    pages: null,
    crawl: null,
    links: null,
  },
  ...patch,
});

const NONE = status({
  connected: false,
  site: null,
  connection: null,
  gate: "missing",
  lastSyncAt: null,
  lastSyncStatus: null,
});

describe("isBingConnected", () => {
  it("is true for a bound site, also when its access expired", () => {
    expect(isBingConnected(status())).toBe(true);
    expect(isBingConnected(status({ gate: "reauth" }))).toBe(true);
  });

  it("is false without a site, without an answer and after a failed request", () => {
    expect(isBingConnected(NONE)).toBe(false);
    expect(isBingConnected(null)).toBe(false);
    expect(isBingConnected(undefined)).toBe(false);
  });
});

describe("bingNavDot", () => {
  it("shows nothing for a source that is not connected", () => {
    expect(bingNavDot(NONE)).toBeNull();
    expect(bingNavDot(null)).toBeNull();
  });

  it("is ok for a healthy connection", () => {
    expect(bingNavDot(status())).toBe("ok");
    expect(bingNavDot(status({ lastSyncStatus: "running" }))).toBe("ok");
  });

  it("asks for attention when access expired or the last sync failed", () => {
    expect(bingNavDot(status({ gate: "reauth" }))).toBe("warn");
    expect(bingNavDot(status({ lastSyncStatus: "auth_expired" }))).toBe("warn");
    expect(bingNavDot(status({ lastSyncStatus: "failed" }))).toBe("bad");
  });
});

describe("searchPerformanceDot", () => {
  it("has no dot when neither source is connected", () => {
    expect(searchPerformanceDot(null, null)).toBeNull();
  });

  it("is the dot of the one source that is connected", () => {
    expect(searchPerformanceDot("ok", null)).toBe("ok");
    expect(searchPerformanceDot(null, "warn")).toBe("warn");
  });

  it("lets the source needing attention win", () => {
    expect(searchPerformanceDot("ok", "warn")).toBe("warn");
    expect(searchPerformanceDot("warn", "ok")).toBe("warn");
    expect(searchPerformanceDot("warn", "bad")).toBe("bad");
    expect(searchPerformanceDot("ok", "ok")).toBe("ok");
  });
});

describe("bingState", () => {
  it.each([
    [{ lastSyncStatus: "ok" }, "current", "ok"],
    [{ lastSyncStatus: "queued" }, "running", "blue"],
    [{ lastSyncStatus: "running" }, "running", "blue"],
    [{ lastSyncStatus: "partial" }, "partial", "warn"],
    [{ lastSyncStatus: "failed" }, "failed", "bad"],
    [{ lastSyncStatus: null }, "notStarted", "neutral"],
    [{ lastSyncStatus: "auth_expired" }, "expired", "warn"],
    [{ gate: "reauth", lastSyncStatus: "ok" }, "expired", "warn"],
  ] as const)("reads %j as %s", (patch, key, tone) => {
    expect(bingState(status(patch as Partial<BingStatus>))).toEqual({
      key,
      tone,
    });
  });
});

describe("bingActions", () => {
  it("offers connect when the server can connect and nothing is bound", () => {
    expect(bingActions(NONE)).toMatchObject({
      connect: true,
      notConfigured: false,
      sync: false,
      disconnect: false,
    });
  });

  it("says the server is not set up instead of offering connect", () => {
    expect(bingActions({ ...NONE, configured: false })).toMatchObject({
      connect: false,
      notConfigured: true,
    });
  });

  it("offers sync, reconnect and disconnect while connected", () => {
    expect(bingActions(status())).toMatchObject({
      connect: false,
      sync: true,
      reconnect: true,
      disconnect: true,
    });
  });

  it("withholds sync while access is expired, but offers reconnect", () => {
    expect(bingActions(status({ gate: "reauth" }))).toMatchObject({
      sync: false,
      reconnect: true,
      disconnect: true,
    });
  });

  it("offers nothing before the status is known", () => {
    expect(bingActions(null)).toEqual({
      connect: false,
      notConfigured: false,
      reconnect: false,
      sync: false,
      disconnect: false,
    });
  });
});
