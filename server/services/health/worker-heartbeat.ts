import { rm, utimes, writeFile } from "node:fs/promises";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";

import { getRedis } from "#server/infra/redis";
import { componentLogger } from "#server/infra/logger";

const log = componentLogger("workerHeartbeat");

/**
 * Worker liveness, from the worker side and from the reader side.
 *
 * The workers process serves no HTTP, so it cannot answer a probe. It
 * announces itself instead: a timer stamps "instance X was alive at time T"
 * where two different consumers can see it.
 *
 * ## Two sinks, one timer, on purpose
 *
 * 1. **Redis** — a sorted set keyed by instance id, score = epoch ms. This is
 *    what makes a dead worker visible to something that is not the worker:
 *    the app's GET /api/health and GET /api/health/worker read it. It is also
 *    the only sink that can answer "how many workers are running", which a
 *    per-container check structurally cannot.
 *
 * 2. **A local file's mtime** — this is what the *worker container's own*
 *    `healthcheck:` runs against. A container's health must not depend on
 *    another container: pointing the worker's healthcheck at the app's
 *    /api/health/worker would mark every worker unhealthy whenever the app is
 *    down or the network partitions, which is the opposite of what a
 *    healthcheck is for. The file is written by the same timer as the Redis
 *    entry, so the two cannot disagree about whether this process is alive.
 *
 * A sorted set rather than one key per instance with a TTL: reading "which
 * workers are alive" from per-instance keys means SCAN over a keyspace that
 * also holds every BullMQ and cache key. ZRANGE over a set with one member
 * per worker process is O(small) and exact.
 */

/** Sorted set: member = instance id, score = epoch ms of last heartbeat. */
export const WORKER_HEARTBEAT_KEY = "rankheld:health:workers";

/** How often the worker stamps itself. */
export const WORKER_HEARTBEAT_INTERVAL_MS = 15_000;

/**
 * How old a heartbeat may be before the instance counts as dead. Four missed
 * beats: a worker doing a long synchronous stretch, or a Redis blip, must not
 * flap the reading, and 60s is still well inside "somebody notices".
 */
export const WORKER_HEARTBEAT_STALE_MS = 60_000;

/**
 * Path the container healthcheck stats. Under /tmp because the runtime image
 * runs as `USER node` and /tmp is the one writable location guaranteed in
 * every deployment (Coolify, plain compose, and a developer's `pnpm
 * dev:worker` alike).
 */
export const WORKER_HEARTBEAT_FILE = join(
  tmpdir(),
  "rankheld-worker-heartbeat",
);

/** Identifies one worker *process*, so N replicas count as N. */
export function workerInstanceId(): string {
  return `${hostname()}:${process.pid}`;
}

/**
 * Stale entries are pruned by the writer rather than the reader, so the read
 * path stays a single command. Ten stale windows of history is enough for an
 * admin to see "the worker died ten minutes ago" and small enough that the
 * set never grows without bound.
 */
const RETENTION_MS = WORKER_HEARTBEAT_STALE_MS * 10;

async function touchHeartbeatFile(at: number): Promise<void> {
  // Create-if-absent, then set mtime explicitly. writeFile alone would also
  // update mtime, but only on a filesystem that has not been mounted
  // `noatime`-adjacent in some surprising way; utimes says what we mean.
  await writeFile(WORKER_HEARTBEAT_FILE, `${at}\n`, "utf8");
  const seconds = at / 1000;
  await utimes(WORKER_HEARTBEAT_FILE, seconds, seconds);
}

/** One heartbeat. Exported for the test; production uses the timer below. */
export async function writeWorkerHeartbeat(
  instanceId = workerInstanceId(),
  now = Date.now(),
): Promise<void> {
  const redis = getRedis();
  await redis.zadd(WORKER_HEARTBEAT_KEY, now, instanceId);
  await redis.zremrangebyscore(
    WORKER_HEARTBEAT_KEY,
    "-inf",
    now - RETENTION_MS,
  );
  await touchHeartbeatFile(now);
}

/**
 * Removes this instance's mark. Called from the workers' SIGTERM/SIGINT path
 * so a *graceful* shutdown reads as "no worker running" immediately, rather
 * than as a worker that is alive for another 60 seconds and then mysteriously
 * stops. A crash has no such courtesy, which is what the staleness window is
 * for.
 */
export async function clearWorkerHeartbeat(
  instanceId = workerInstanceId(),
): Promise<void> {
  await getRedis().zrem(WORKER_HEARTBEAT_KEY, instanceId);
  await rm(WORKER_HEARTBEAT_FILE, { force: true });
}

let heartbeatTimer: NodeJS.Timeout | null = null;

/**
 * Starts the heartbeat timer and writes the first beat immediately, so a
 * container that has just started is visible without waiting an interval.
 *
 * A failed beat is logged and swallowed: Redis being briefly unreachable is
 * something the staleness window already expresses, and killing the worker
 * process over a failed *observability* write would turn a monitoring blip
 * into an outage.
 */
export async function startWorkerHeartbeat(): Promise<void> {
  if (heartbeatTimer) return;

  const beat = async () => {
    try {
      await writeWorkerHeartbeat();
    } catch (error) {
      log.error({ err: error }, "worker heartbeat write failed");
    }
  };

  await beat();
  heartbeatTimer = setInterval(() => void beat(), WORKER_HEARTBEAT_INTERVAL_MS);
  // Do not let a heartbeat timer alone hold the event loop open.
  heartbeatTimer.unref?.();
}

/** Stops the timer and clears this instance's mark. Safe to call twice. */
export async function stopWorkerHeartbeat(): Promise<void> {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
  try {
    await clearWorkerHeartbeat();
  } catch (error) {
    log.error({ err: error }, "worker heartbeat clear failed");
  }
}

export type WorkerLiveness = {
  /** Instances that beat within WORKER_HEARTBEAT_STALE_MS. */
  live: number;
  /** Epoch ms of the most recent beat from any instance, live or not. */
  lastHeartbeatAtMs: number | null;
  staleAfterMs: number;
};

/**
 * Reader side. One ZRANGE over a set holding one member per worker process
 * (pruned to RETENTION_MS by the writer), so this stays O(replicas) no matter
 * how long the deployment has been up.
 */
export async function readWorkerLiveness(
  now = Date.now(),
): Promise<WorkerLiveness> {
  const flat = await getRedis().zrange(
    WORKER_HEARTBEAT_KEY,
    0,
    -1,
    "WITHSCORES",
  );

  let live = 0;
  let lastHeartbeatAtMs: number | null = null;

  for (let index = 1; index < flat.length; index += 2) {
    const score = Number(flat[index]);
    if (!Number.isFinite(score)) continue;
    if (lastHeartbeatAtMs === null || score > lastHeartbeatAtMs) {
      lastHeartbeatAtMs = score;
    }
    if (now - score <= WORKER_HEARTBEAT_STALE_MS) live += 1;
  }

  return {
    live,
    lastHeartbeatAtMs,
    staleAfterMs: WORKER_HEARTBEAT_STALE_MS,
  };
}
