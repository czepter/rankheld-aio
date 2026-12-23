import { createHash } from "node:crypto";

import { getRedis } from "#server/infra/redis";

/** Bump when the shape of a cached series changes. */
export const MILESTONE_CACHE_VERSION = "v1";
/**
 * Late corrections of past rows (backfills, repairs, carried-forward values)
 * do not move the newest day the key is built from; this is how long they may
 * stay invisible.
 */
export const MILESTONE_CACHE_SECONDS = 6 * 60 * 60;
/**
 * How long a request waits for Redis. ioredis queues commands while it is
 * disconnected and never settles them, so without a limit a Redis outage would
 * hang the request instead of reading as a miss.
 */
export const MILESTONE_CACHE_WAIT_MS = 200;

/** Where computed series are kept. Redis in production. */
export interface MilestoneCache {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds: number): Promise<void>;
}

export const redisMilestoneCache: MilestoneCache = {
  async get(key) {
    const redis = getRedis();
    return redis.status === "ready" ? redis.get(key) : null;
  },
  async set(key, value, ttlSeconds) {
    const redis = getRedis();
    if (redis.status === "ready") await redis.set(key, value, "EX", ttlSeconds);
  },
};

const digest = (parts: readonly (string | number | null)[]) =>
  createHash("sha1").update(parts.join("|")).digest("hex").slice(0, 20);

const sortedIds = (ids: readonly number[]) =>
  [...new Set(ids)].sort((a, b) => a - b);

/**
 * Search Console series: the project, its properties, the first and the newest
 * stored day. The first day is part of it so a backfill that reaches further
 * back does not serve the shorter series; `dayStamp` says how much of the
 * newest day is stored, so a same-day re-sync does not serve the older figures.
 */
export function searchConsoleCacheKey(
  projectId: number,
  propertyIds: readonly number[],
  firstDate: string,
  latestDate: string,
  dayStamp: string,
): string {
  return [
    "milestones",
    MILESTONE_CACHE_VERSION,
    "gsc",
    projectId,
    digest([sortedIds(propertyIds).join(","), firstDate, latestDate, dayStamp]),
  ].join(":");
}

/**
 * Keyword series: the project, its active units, its domain, the first and the
 * newest stored ranking, today (the series runs on to today, carrying the
 * last values forward) and `dayStamp`, how much of the newest day is stored
 * (units that land later the same day, retried measurements).
 */
export function serpCacheKey(
  projectId: number,
  unitIds: readonly number[],
  domain: string,
  firstDate: string,
  latestDate: string,
  today: string,
  dayStamp: string,
): string {
  return [
    "milestones",
    MILESTONE_CACHE_VERSION,
    "serp",
    projectId,
    digest([
      sortedIds(unitIds).join(","),
      domain,
      firstDate,
      latestDate,
      today,
      dayStamp,
    ]),
  ].join(":");
}

/** The promise's value, or `null` when it fails or takes longer than `ms`. */
export async function withinWait<T>(
  run: () => Promise<T>,
  ms: number,
): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      run(),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), ms);
      }),
    ]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The value under `key`, or what `compute` returns, stored for the next
 * request. The cache is an optimisation: a Redis error, an unanswered command
 * (see `MILESTONE_CACHE_WAIT_MS`) or an entry that does not parse falls back
 * to computing and is not reported. The write is not awaited.
 */
export async function cached<T>(
  cache: MilestoneCache,
  key: string,
  compute: () => Promise<T>,
  waitMs = MILESTONE_CACHE_WAIT_MS,
): Promise<T> {
  const hit = await withinWait(() => cache.get(key), waitMs);
  if (hit !== null) {
    try {
      return JSON.parse(hit) as T;
    } catch {
      // Read as a miss.
    }
  }
  const value = await compute();
  void withinWait(
    () => cache.set(key, JSON.stringify(value), MILESTONE_CACHE_SECONDS),
    waitMs,
  );
  return value;
}
