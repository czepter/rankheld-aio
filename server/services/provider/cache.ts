import { randomUUID } from "node:crypto";

import { componentLogger } from "#server/infra/logger";
import { getRedis } from "#server/infra/redis";
import * as providerCacheRepo from "#server/repositories/provider-cache.repo";

const log = componentLogger("providerCache");

/** Largest payload kept in Redis (bytes of JSON). Bigger ones live in Postgres only. */
export const HOT_COPY_MAX_BYTES = 256 * 1024;
/** Longest a hot copy lives, whatever the entry's own lifetime. */
export const HOT_COPY_MAX_TTL_SECONDS = 60 * 60;
/** Payloads above this are returned to the caller but not stored at all. */
export const CACHE_MAX_PAYLOAD_BYTES = 5 * 1024 * 1024;
/** Shortest lifetime of the lock that makes parallel duplicates one call. */
export const LOCK_TTL_SECONDS = 60;
/** What a call needs on top of its transport time: refine, the ledger write. */
export const LOCK_MARGIN_SECONDS = 30;
/** How long "the holder timed out and may have been billed" is remembered. */
export const POSSIBLY_BILLED_TTL_SECONDS = 300;

/**
 * The lock must outlive the call it guards, or a parallel duplicate can start a
 * second paid call while the first is still running. `callBudgetMs` is the
 * longest the call can take (every attempt at its full timeout).
 */
export function lockTtlSecondsFor(callBudgetMs: number): number {
  return Math.max(
    LOCK_TTL_SECONDS,
    Math.ceil(callBudgetMs / 1000) + LOCK_MARGIN_SECONDS,
  );
}

export type CacheScope = { projectId: number | null };

export type CachedAnswer = {
  payload: unknown;
  costUsd: number;
  fetchedAt: Date;
  expiresAt: Date;
  ledgerEntryId: number | null;
};

function scopeKey(scope: CacheScope): string {
  return scope.projectId === null ? "system" : String(scope.projectId);
}

function hotKey(scope: CacheScope, cacheKey: string): string {
  return `provider:cache:${scopeKey(scope)}:${cacheKey}`;
}

function lockKey(scope: CacheScope, cacheKey: string): string {
  return `provider:lock:${scopeKey(scope)}:${cacheKey}`;
}

type HotValue = {
  payload: unknown;
  costUsd: number;
  fetchedAt: string;
  expiresAt: string;
  ledgerEntryId: number | null;
};

async function readHot(
  scope: CacheScope,
  cacheKey: string,
  now: Date,
): Promise<CachedAnswer | null> {
  try {
    const raw = await getRedis().get(hotKey(scope, cacheKey));
    if (!raw) return null;
    const value = JSON.parse(raw) as HotValue;
    const expiresAt = new Date(value.expiresAt);
    // The Redis TTL is the cap; the stored date is the truth.
    if (!(expiresAt.getTime() > now.getTime())) return null;
    return {
      payload: value.payload,
      costUsd: value.costUsd,
      fetchedAt: new Date(value.fetchedAt),
      expiresAt,
      ledgerEntryId: value.ledgerEntryId,
    };
  } catch (error) {
    // Redis being down or the key evicted falls through to Postgres.
    log.warn({ err: error }, "provider cache hot read failed");
    return null;
  }
}

async function writeHot(
  scope: CacheScope,
  cacheKey: string,
  answer: CachedAnswer,
  now: Date,
): Promise<void> {
  try {
    const text = JSON.stringify({
      payload: answer.payload,
      costUsd: answer.costUsd,
      fetchedAt: answer.fetchedAt.toISOString(),
      expiresAt: answer.expiresAt.toISOString(),
      ledgerEntryId: answer.ledgerEntryId,
    } satisfies HotValue);
    if (Buffer.byteLength(text) > HOT_COPY_MAX_BYTES) return;
    const remaining = Math.floor(
      (answer.expiresAt.getTime() - now.getTime()) / 1000,
    );
    const ttl = Math.min(remaining, HOT_COPY_MAX_TTL_SECONDS);
    if (ttl <= 0) return;
    await getRedis().set(hotKey(scope, cacheKey), text, "EX", ttl);
  } catch (error) {
    log.warn({ err: error }, "provider cache hot write failed");
  }
}

function answerOf(row: providerCacheRepo.ProviderCacheRow): CachedAnswer {
  return {
    payload: row.payload,
    costUsd: row.costUsd,
    fetchedAt: row.fetchedAt,
    expiresAt: row.expiresAt,
    ledgerEntryId: row.ledgerEntryId,
  };
}

/**
 * The stored answer of a scope, expired or not, with `stale` saying which.
 * Only for showing a result that was paid for (`peek` with `allowExpired`):
 * whether a request is free is decided with `readCachedAnswer`, which never
 * returns an expired one. A stale answer gets no hot copy.
 */
export async function readStoredAnswer(
  scope: CacheScope,
  cacheKey: string,
  now: Date,
): Promise<(CachedAnswer & { stale: boolean }) | null> {
  const hot = await readHot(scope, cacheKey, now);
  if (hot) return { ...hot, stale: false };

  const row = await providerCacheRepo.findStored(scope.projectId, cacheKey);
  if (!row) return null;
  const answer = answerOf(row);
  const stale = !(answer.expiresAt.getTime() > now.getTime());
  if (!stale) await writeHot(scope, cacheKey, answer, now);
  return { ...answer, stale };
}

/**
 * The cached answer of a scope, hot copy first. `newerThan` rejects answers
 * fetched before that moment: a `refresh` request, and the callers waiting for
 * it, must not be served the entry being replaced.
 */
export async function readCachedAnswer(
  scope: CacheScope,
  cacheKey: string,
  now: Date,
  newerThan?: Date,
): Promise<CachedAnswer | null> {
  const fresh = (answer: CachedAnswer | null) =>
    answer && (!newerThan || answer.fetchedAt >= newerThan) ? answer : null;

  const hot = fresh(await readHot(scope, cacheKey, now));
  if (hot) return hot;

  const row = await providerCacheRepo.findValid(scope.projectId, cacheKey, now);
  if (!row) return null;
  const result = fresh(answerOf(row));
  // A Redis miss with a Postgres hit refills the hot copy.
  if (result) await writeHot(scope, cacheKey, result, now);
  return result;
}

/** Warms the Redis copy after the Postgres row has committed. */
export async function rememberCachedAnswer(
  scope: CacheScope,
  cacheKey: string,
  answer: CachedAnswer,
  now: Date,
): Promise<void> {
  await writeHot(scope, cacheKey, answer, now);
}

export type RequestLock = {
  release: () => Promise<void>;
  /**
   * The request may have been billed without an answer. The key is rewritten
   * as a marker with its own TTL (`POSSIBLY_BILLED_TTL_SECONDS`) whether or not
   * the lock is still there, so waiters and identical requests answer at once
   * instead of paying for the same question again, and the marker always ends.
   */
  keepAfterPossibleBill: () => Promise<void>;
};

const BILLED_LOCK_VALUE = "possibly-billed";

const RELEASE_SCRIPT =
  "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end";

/**
 * `SET NX EX ttl`: the first of several identical requests gets the lock and
 * calls the provider, the others wait. Returns `null` when somebody else holds
 * it. Redis being unavailable returns a lock that does nothing: the call goes
 * ahead (a duplicate call is cheaper than a failed request). `ttlSeconds` comes
 * from `lockTtlSecondsFor` and must cover the whole call.
 */
export async function tryAcquireRequestLock(
  scope: CacheScope,
  cacheKey: string,
  ttlSeconds: number = LOCK_TTL_SECONDS,
): Promise<RequestLock | null> {
  const key = lockKey(scope, cacheKey);
  const token = randomUUID();
  try {
    const redis = getRedis();
    const ok = await redis.set(key, token, "EX", ttlSeconds, "NX");
    if (ok !== "OK") return null;
    return {
      release: async () => {
        try {
          await redis.eval(RELEASE_SCRIPT, 1, key, token);
        } catch (error) {
          log.warn({ err: error }, "provider lock release failed");
        }
      },
      keepAfterPossibleBill: async () => {
        try {
          // An explicit EX: when the lock has run out, KEEPTTL would create
          // the key without any expiry and block the request for good.
          await redis.set(
            key,
            BILLED_LOCK_VALUE,
            "EX",
            POSSIBLY_BILLED_TTL_SECONDS,
          );
        } catch (error) {
          log.warn({ err: error }, "provider lock could not be marked");
        }
      },
    };
  } catch (error) {
    log.warn({ err: error }, "provider lock unavailable; calling without it");
    return { release: async () => {}, keepAfterPossibleBill: async () => {} };
  }
}

/** True while the holder of the lock ended without an answer but maybe billed. */
export async function isLockHeldAfterPossibleBill(
  scope: CacheScope,
  cacheKey: string,
): Promise<boolean> {
  try {
    return (
      (await getRedis().get(lockKey(scope, cacheKey))) === BILLED_LOCK_VALUE
    );
  } catch {
    return false;
  }
}
