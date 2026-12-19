import { describe, expect, it, vi } from "vitest";

import {
  MILESTONE_CACHE_SECONDS,
  MILESTONE_CACHE_WAIT_MS,
  cached,
  searchConsoleCacheKey,
  serpCacheKey,
  type MilestoneCache,
} from "../cache";

vi.mock("#server/infra/redis", () => ({ getRedis: vi.fn() }));

function fakeCache() {
  const store = new Map<string, string>();
  const ttls: number[] = [];
  const cache: MilestoneCache = {
    get: async (key) => store.get(key) ?? null,
    async set(key, value, ttl) {
      store.set(key, value);
      ttls.push(ttl);
    },
  };
  return { cache, store, ttls };
}

describe("cached", () => {
  it("computes on a miss and stores the value for six hours", async () => {
    const { cache, store, ttls } = fakeCache();
    const compute = vi.fn(async () => ({ a: [1, 2] }));

    expect(await cached(cache, "k", compute)).toEqual({ a: [1, 2] });
    expect(compute).toHaveBeenCalledTimes(1);
    expect(store.get("k")).toBe('{"a":[1,2]}');
    expect(ttls).toEqual([MILESTONE_CACHE_SECONDS]);
    expect(MILESTONE_CACHE_SECONDS).toBe(21_600);
  });

  it("returns the stored value on a hit without computing", async () => {
    const { cache, store } = fakeCache();
    store.set("k", '{"a":[3]}');
    const compute = vi.fn(async () => ({ a: [1] }));

    expect(await cached(cache, "k", compute)).toEqual({ a: [3] });
    expect(compute).not.toHaveBeenCalled();
  });

  it("computes again when the key changed", async () => {
    const { cache } = fakeCache();
    const compute = vi.fn(async () => 1);
    await cached(cache, "one", compute);
    await cached(cache, "two", compute);
    await cached(cache, "one", compute);
    expect(compute).toHaveBeenCalledTimes(2);
  });

  it("computes when reading fails, and still returns the value when writing fails", async () => {
    const broken: MilestoneCache = {
      get: async () => {
        throw new Error("redis down");
      },
      set: async () => {
        throw new Error("redis down");
      },
    };
    expect(await cached(broken, "k", async () => 7)).toBe(7);
  });

  it("does not wait for a Redis that never answers", async () => {
    vi.useFakeTimers();
    try {
      const silent: MilestoneCache = {
        get: () => new Promise(() => {}),
        set: () => new Promise(() => {}),
      };
      const result = cached(silent, "k", async () => 5);
      await vi.advanceTimersByTimeAsync(MILESTONE_CACHE_WAIT_MS + 1);
      expect(await result).toBe(5);
    } finally {
      vi.useRealTimers();
    }
  });

  it("returns without waiting for the write", async () => {
    let finishWrite = () => {};
    const slowWrite: MilestoneCache = {
      get: async () => null,
      set: () => new Promise<void>((resolve) => (finishWrite = resolve)),
    };
    expect(await cached(slowWrite, "k", async () => 6)).toBe(6);
    finishWrite();
  });

  it("treats an entry that does not parse as a miss", async () => {
    const { cache, store } = fakeCache();
    store.set("k", "{broken");
    expect(await cached(cache, "k", async () => 9)).toBe(9);
    expect(store.get("k")).toBe("9");
  });
});

describe("searchConsoleCacheKey", () => {
  const base = searchConsoleCacheKey(
    4,
    [2, 1],
    "2026-01-01",
    "2026-07-12",
    "3:1",
  );

  it("does not depend on the order of the properties", () => {
    expect(
      searchConsoleCacheKey(4, [1, 2], "2026-01-01", "2026-07-12", "3:1"),
    ).toBe(base);
  });

  it("changes with the project, the properties and the first or newest day", () => {
    const keys = [
      searchConsoleCacheKey(5, [1, 2], "2026-01-01", "2026-07-12", "3:1"),
      searchConsoleCacheKey(4, [1, 2, 3], "2026-01-01", "2026-07-12", "3:1"),
      searchConsoleCacheKey(4, [1, 2], "2025-12-01", "2026-07-12", "3:1"),
      searchConsoleCacheKey(4, [1, 2], "2026-01-01", "2026-07-13", "3:1"),
      searchConsoleCacheKey(4, [1, 2], "2026-01-01", "2026-07-12", "4:1"),
    ];
    expect(new Set([base, ...keys]).size).toBe(6);
  });

  it("carries a version tag", () => {
    expect(base).toMatch(/^milestones:v\d+:gsc:4:/);
  });
});

describe("serpCacheKey", () => {
  const base = serpCacheKey(
    4,
    [9, 3],
    "example.com",
    "2026-06-01",
    "2026-07-12",
    "2026-07-15",
    "3:1",
  );

  it("does not depend on the order of the units", () => {
    expect(
      serpCacheKey(
        4,
        [3, 9],
        "example.com",
        "2026-06-01",
        "2026-07-12",
        "2026-07-15",
        "3:1",
      ),
    ).toBe(base);
  });

  it("changes with the unit set, the newest ranking, today and how much of the newest day is stored", () => {
    const keys = [
      serpCacheKey(
        4,
        [3, 9, 11],
        "example.com",
        "2026-06-01",
        "2026-07-12",
        "2026-07-15",
        "3:1",
      ),
      serpCacheKey(
        4,
        [3, 9],
        "example.com",
        "2026-06-01",
        "2026-07-13",
        "2026-07-15",
        "3:1",
      ),
      serpCacheKey(
        4,
        [3, 9],
        "example.com",
        "2026-06-01",
        "2026-07-12",
        "2026-07-16",
        "3:1",
      ),
      serpCacheKey(
        4,
        [3, 9],
        "example.org",
        "2026-06-01",
        "2026-07-12",
        "2026-07-15",
        "3:1",
      ),
      serpCacheKey(
        5,
        [3, 9],
        "example.com",
        "2026-06-01",
        "2026-07-12",
        "2026-07-15",
        "3:1",
      ),
      serpCacheKey(
        4,
        [3, 9],
        "example.com",
        "2026-06-01",
        "2026-07-12",
        "2026-07-15",
        "5:1",
      ),
    ];
    expect(new Set([base, ...keys]).size).toBe(7);
  });

  it("carries a version tag", () => {
    expect(base).toMatch(/^milestones:v\d+:serp:4:/);
  });
});
