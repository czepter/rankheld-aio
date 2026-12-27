import { describe, expect, it, vi } from "vitest";

import { closedMeasurementDay } from "#server/services/serp/measurement";
import {
  fillMissingMeasurementsOncePerDay,
  fillMissingRedisKey,
  type FillMissingGateStore,
} from "#server/services/serp/reconcile";

function makeMemoryStore(): {
  store: FillMissingGateStore;
  entries: Map<string, { value: string; ttlSeconds: number }>;
  get: ReturnType<typeof vi.fn>;
  set: ReturnType<typeof vi.fn>;
} {
  const entries = new Map<string, { value: string; ttlSeconds: number }>();
  const get = vi.fn(async (key: string) => entries.get(key)?.value ?? null);
  const set = vi.fn(async (key: string, value: string, ttlSeconds: number) => {
    entries.set(key, { value, ttlSeconds });
    return "OK";
  });
  return { store: { get, set }, entries, get, set };
}

describe("closedMeasurementDay", () => {
  it("advances once every 24h at 06:00 UTC (WINDOW_GRACE_HOURS)", () => {
    expect(closedMeasurementDay(new Date("2026-07-15T05:30:00Z"))).toBe(
      "2026-07-14",
    );
    expect(closedMeasurementDay(new Date("2026-07-15T06:00:00Z"))).toBe(
      "2026-07-15",
    );
    expect(closedMeasurementDay(new Date("2026-07-16T05:30:00Z"))).toBe(
      "2026-07-15",
    );
    expect(closedMeasurementDay(new Date("2026-07-16T06:00:00Z"))).toBe(
      "2026-07-16",
    );
  });
});

describe("fillMissingMeasurementsOncePerDay", () => {
  it("runs fillMissingMeasurements once per closed UTC day across 48 half-hour ticks (144 -> 3 queries/day)", async () => {
    const { store, entries } = makeMemoryStore();
    const fill = vi.fn(async () => ({ dates: ["2026-07-14"], inserted: 2 }));

    const startMs = Date.parse("2026-07-15T06:00:00Z");
    const results = [];
    for (let tick = 0; tick < 48; tick += 1) {
      const now = new Date(startMs + tick * 30 * 60_000);
      results.push(
        await fillMissingMeasurementsOncePerDay({ now, store, fill }),
      );
    }

    expect(fill).toHaveBeenCalledTimes(1);
    expect(results[0]).toEqual({
      skipped: false,
      dates: ["2026-07-14"],
      inserted: 2,
    });
    expect(results.slice(1).every((r) => r.skipped && r.inserted === 0)).toBe(
      true,
    );
    expect(entries.get("serp:fill-missing:2026-07-15")).toEqual({
      value: "1",
      ttlSeconds: 36 * 60 * 60,
    });

    // Next closed UTC day at 06:00 UTC runs again with the new key.
    const nextDayNow = new Date("2026-07-16T06:00:00Z");
    const nextResult = await fillMissingMeasurementsOncePerDay({
      now: nextDayNow,
      store,
      fill,
    });
    expect(fill).toHaveBeenCalledTimes(2);
    expect(nextResult.skipped).toBe(false);
    expect(entries.has(fillMissingRedisKey(nextDayNow))).toBe(true);
  });

  it("falls through cleanly when Redis is unavailable on get or set", async () => {
    const brokenStore: FillMissingGateStore = {
      get: vi.fn(async () => {
        throw new Error("ECONNREFUSED");
      }),
      set: vi.fn(async () => {
        throw new Error("ECONNREFUSED");
      }),
    };
    const fill = vi.fn(async () => ({ dates: ["2026-07-14"], inserted: 1 }));

    const result = await fillMissingMeasurementsOncePerDay({
      now: new Date("2026-07-15T12:00:00Z"),
      store: brokenStore,
      fill,
    });

    expect(fill).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      skipped: false,
      dates: ["2026-07-14"],
      inserted: 1,
    });
  });

  it("does not mark the day done when fillMissingMeasurements throws so the next tick retries", async () => {
    const { store, entries } = makeMemoryStore();
    const fill = vi
      .fn<() => Promise<{ dates: string[]; inserted: number }>>()
      .mockRejectedValueOnce(new Error("transient db error"))
      .mockResolvedValueOnce({ dates: ["2026-07-14"], inserted: 3 });

    const now = new Date("2026-07-15T06:00:00Z");
    await expect(
      fillMissingMeasurementsOncePerDay({ now, store, fill }),
    ).rejects.toThrow("transient db error");
    expect(entries.size).toBe(0);

    const retry = await fillMissingMeasurementsOncePerDay({
      now: new Date("2026-07-15T06:30:00Z"),
      store,
      fill,
    });
    expect(retry).toEqual({
      skipped: false,
      dates: ["2026-07-14"],
      inserted: 3,
    });
    expect(entries.has("serp:fill-missing:2026-07-15")).toBe(true);
  });

  it("bypasses the Redis gate when force is true", async () => {
    const { store, get, set } = makeMemoryStore();
    const fill = vi.fn(async () => ({ dates: [], inserted: 0 }));
    const now = new Date("2026-07-15T12:00:00Z");

    await fillMissingMeasurementsOncePerDay({ now, store, fill, force: true });
    await fillMissingMeasurementsOncePerDay({ now, store, fill, force: true });

    expect(fill).toHaveBeenCalledTimes(2);
    expect(get).not.toHaveBeenCalled();
    expect(set).not.toHaveBeenCalled();
  });
});
