import { Redis } from "ioredis";

import { getEnv } from "./env";

/**
 * The process's Redis connections, created on first use.
 *
 * Nine modules used to do this at module scope:
 *
 *   const redis = new Redis(process.env.REDIS_URL || "redis://localhost:6379", {
 *     maxRetriesPerRequest: null,
 *   });
 *
 * Two consequences, both real rather than theoretical. First, *importing* any
 * of those modules opened a TCP connection — which is why unit tests that only
 * wanted to call a pure helper started dialling Redis, and why CI needed a
 * Redis service added before it would go green. Second, a single process held
 * nine or more connections where one would do, each with its own reconnect
 * loop and its own error handler.
 *
 * Lazy construction fixes both: nothing connects until something actually
 * issues a command.
 *
 * ## Why two connections and not one
 *
 * BullMQ Workers sit inside blocking commands (BZPOPMIN / BRPOPLPUSH) for
 * seconds at a time. ioredis pipelines everything onto one socket in order, so
 * any general-purpose command — a metrics INCR, a cache MSET, a rate-limit
 * check — issued on a connection that BullMQ is blocking on waits behind that
 * block. BullMQ also requires `maxRetriesPerRequest: null` and refuses to
 * accept an instance without it, and it attaches its own error/close/ready
 * listeners plus a version check to whatever client it is handed.
 *
 * So: `getRedis()` for application traffic, `getBullConnection()` for queues
 * and workers. Both are still singletons — the split is one connection per
 * *usage class*, not per module.
 *
 * Subscribers are a third case and are already handled correctly at the call
 * sites: a connection in subscriber mode can issue nothing but (P)SUBSCRIBE,
 * so the two SSE endpoints call `.duplicate()` per stream rather than sharing.
 * Do not change those to share a singleton.
 */

/**
 * `maxRetriesPerRequest: null` on both clients.
 *
 * BullMQ mandates it (it throws on an instance configured otherwise). The
 * general-purpose client keeps it because that was the setting eight of the
 * nine original call sites used, and dropping it would change behaviour under
 * a Redis restart: with a finite retry count, in-flight commands reject with
 * MaxRetriesPerRequestError instead of waiting for the reconnect.
 */
const CONNECTION_OPTIONS = { maxRetriesPerRequest: null } as const;

let generalConnection: Redis | null = null;
let bullConnection: Redis | null = null;

/**
 * Shared connection for application Redis traffic: pub/sub publishes, metrics
 * counters, the dashboard cache, rate limiting, MCP session state.
 */
export function getRedis(): Redis {
  generalConnection ??= new Redis(getEnv().REDIS_URL, CONNECTION_OPTIONS);
  return generalConnection;
}

/**
 * Shared connection for BullMQ Queue and Worker instances only. See the header
 * comment for why this is not `getRedis()`.
 */
export function getBullConnection(): Redis {
  bullConnection ??= new Redis(getEnv().REDIS_URL, CONNECTION_OPTIONS);
  return bullConnection;
}

/** Test seam: drop the memoised clients so a test can assert on construction. */
export function __resetRedisForTests(): void {
  generalConnection = null;
  bullConnection = null;
}
