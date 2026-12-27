import { Queue } from "bullmq";

import { getBullConnection, getRedis } from "#server/infra/redis";
import { componentLogger } from "#server/infra/logger";

const log = componentLogger("metrics");

/**
 * Observability and metrics tracking system
 *
 * Tracks:
 * - Queue depth, active workers, event throughput
 * - SSE connection count per project
 * - Cache hit/miss ratios
 *
 * Storage: Redis with daily rollover (metrics:{date}:{metric_type})
 * Exposure: GET /api/admin/metrics (admin-only)
 */

export interface MetricsData {
  queueMetrics: {
    [queueName: string]: {
      depth: number;
      activeWorkers: number;
      completed: number;
      failed: number;
    };
  };
  sseMetrics: {
    activeConnections: number;
    connectionsPerProject: { [projectId: number]: number };
  };
  cacheMetrics: {
    hitCount: number;
    missCount: number;
    hitRatio: number;
  };
  timestamp: string;
}

/**
 * Get current date in YYYY-MM-DD format for Redis key rotation
 */
function getMetricsDate(): string {
  const now = new Date();
  const dateStr = now.toISOString().split("T")[0];
  return dateStr || new Date().toLocaleDateString("en-CA");
}

/**
 * Record worker job start
 */
export async function recordWorkerStart(queueName: string): Promise<void> {
  const date = getMetricsDate();
  const key = `metrics:${date}:workers:${queueName}:started`;

  try {
    await getRedis().incr(key);
    // Set expiration: keep metrics for 30 days
    await getRedis().expire(key, 30 * 24 * 60 * 60);
  } catch (err) {
    log.warn({ err, queueName }, "failed to record worker start");
  }
}

/**
 * Record worker job completion with duration
 */
export async function recordWorkerComplete(
  queueName: string,
  durationMs: number,
): Promise<void> {
  const date = getMetricsDate();
  const completedKey = `metrics:${date}:workers:${queueName}:completed`;
  const durationKey = `metrics:${date}:workers:${queueName}:duration_ms`;

  try {
    await getRedis().incr(completedKey);
    await getRedis().incrby(durationKey, durationMs);
    await getRedis().expire(completedKey, 30 * 24 * 60 * 60);
    await getRedis().expire(durationKey, 30 * 24 * 60 * 60);
  } catch (err) {
    log.warn({ err, queueName }, "failed to record worker completion");
  }
}

/**
 * Record worker job failure
 */
export async function recordWorkerFailure(queueName: string): Promise<void> {
  const date = getMetricsDate();
  const key = `metrics:${date}:workers:${queueName}:failed`;

  try {
    await getRedis().incr(key);
    await getRedis().expire(key, 30 * 24 * 60 * 60);
  } catch (err) {
    log.warn({ err, queueName }, "failed to record worker failure");
  }
}

/**
 * Record SSE connection established
 */
export async function recordSseConnection(projectId: number): Promise<void> {
  const date = getMetricsDate();
  const activeKey = `metrics:${date}:sse:active_connections`;
  const projectKey = `metrics:${date}:sse:connections_by_project:${projectId}`;

  try {
    await getRedis().incr(activeKey);
    await getRedis().incr(projectKey);
    await getRedis().expire(activeKey, 30 * 24 * 60 * 60);
    await getRedis().expire(projectKey, 30 * 24 * 60 * 60);
  } catch (err) {
    log.warn({ err, projectId }, "failed to record an SSE connection");
  }
}

/**
 * Record SSE connection disconnected
 */
export async function recordSseDisconnect(projectId: number): Promise<void> {
  const date = getMetricsDate();
  const activeKey = `metrics:${date}:sse:active_connections`;
  const projectKey = `metrics:${date}:sse:connections_by_project:${projectId}`;

  try {
    const current = await getRedis().decr(activeKey);
    await getRedis().decr(projectKey);
    // Keep at 0 minimum
    if (current < 0) {
      await getRedis().set(activeKey, 0);
    }
  } catch (err) {
    log.warn({ err, projectId }, "failed to record an SSE disconnect");
  }
}

/**
 * Record cache hit
 */
export async function recordCacheHit(cacheKey: string): Promise<void> {
  const date = getMetricsDate();
  const key = `metrics:${date}:cache:hits`;

  try {
    await getRedis().incr(key);
    await getRedis().expire(key, 30 * 24 * 60 * 60);
  } catch (err) {
    log.warn({ err, cacheKey }, "failed to record a cache hit");
  }
}

/**
 * Record cache miss
 */
export async function recordCacheMiss(cacheKey: string): Promise<void> {
  const date = getMetricsDate();
  const key = `metrics:${date}:cache:misses`;

  try {
    await getRedis().incr(key);
    await getRedis().expire(key, 30 * 24 * 60 * 60);
  } catch (err) {
    log.warn({ err, cacheKey }, "failed to record a cache miss");
  }
}

/**
 * Delete today's metric counters.
 *
 * These counters live in Redis, not Postgres, so `truncateAll()` — which
 * TRUNCATEs tables — never touched them. That made them genuine cross-file
 * shared state in the integration run: whatever a previous file recorded was
 * still there when the next one asserted. The only reason it was not flaky is
 * that the one assertion reading these numbers guards itself with
 * `if (total > 0)`, which is to say it stops asserting whenever the state is
 * dirty — the failure mode of a leak like this is a test that quietly checks
 * less, not one that goes red.
 *
 * This is deliberately NOT wired into `truncateAll()`. That helper is
 * imported by every database-touching integration file, and importing this
 * module opens an ioredis connection at module scope; adding it there would
 * open (and never close) a Redis connection in ~78 files, which is exactly
 * the leak that DB_POOL_MAX=1 and the afterAll pool-close exist to undo for
 * Postgres. The counters are read by one suite, so that suite resets them.
 */
export async function resetMetricCounters(): Promise<void> {
  const keys = await getRedis().keys(`metrics:${getMetricsDate()}:*`);
  if (keys.length > 0) await getRedis().del(...keys);
}

/**
 * Get current metrics snapshot from Redis
 */
export async function getMetricsSnapshot(): Promise<MetricsData> {
  const date = getMetricsDate();

  try {
    // Get all keys matching metrics pattern for today
    const keys = await getRedis().keys(`metrics:${date}:*`);

    const queueMetrics: MetricsData["queueMetrics"] = {};
    const sseMetrics: MetricsData["sseMetrics"] = {
      activeConnections: 0,
      connectionsPerProject: {},
    };
    let cacheHits = 0;
    let cacheMisses = 0;

    // Fetch all metric values
    for (const key of keys) {
      const value = await getRedis().get(key);
      const numValue = parseInt(value ?? "0", 10);

      if (key.includes(":workers:")) {
        const match = key.match(
          /workers:([^:]+):(started|completed|failed|duration_ms)/,
        );
        if (match) {
          const [, queueName, metricType] = match as [string, string, string];
          if (!queueMetrics[queueName]) {
            queueMetrics[queueName] = {
              depth: 0,
              activeWorkers: 0,
              completed: 0,
              failed: 0,
            };
          }
          if (metricType === "completed") {
            queueMetrics[queueName].completed = numValue;
          } else if (metricType === "failed") {
            queueMetrics[queueName].failed = numValue;
          }
        }
      } else if (key.includes(":sse:")) {
        if (key.includes("active_connections")) {
          sseMetrics.activeConnections = numValue;
        } else if (key.includes("connections_by_project:")) {
          const match = key.match(/connections_by_project:(\d+)/);
          if (match && match[1]) {
            const projectId = parseInt(match[1], 10);
            sseMetrics.connectionsPerProject[projectId] = numValue;
          }
        }
      } else if (key.includes(":cache:")) {
        if (key.includes("hits")) {
          cacheHits = numValue;
        } else if (key.includes("misses")) {
          cacheMisses = numValue;
        }
      }
    }

    // Calculate queue depths from BullMQ (real-time)
    try {
      // This is a simplified approach - in production you might want to query
      // BullMQ directly for actual queue depths
      const queueNames = Object.keys(queueMetrics);
      for (const queueName of queueNames) {
        try {
          const queue = new Queue(queueName, {
            connection: getBullConnection(),
          });
          const count = await queue.count();
          const metric = queueMetrics[queueName];
          if (metric) {
            metric.depth = count;
          }
          await queue.close();
        } catch (err) {
          log.warn({ err, queueName }, "could not read queue depth");
        }
      }
    } catch (err) {
      log.error({ err }, "failed to read queue depths");
    }

    // Calculate cache hit ratio
    const totalCacheRequests = cacheHits + cacheMisses;
    const cacheHitRatio =
      totalCacheRequests > 0 ? cacheHits / totalCacheRequests : 0;

    return {
      queueMetrics,
      sseMetrics,
      cacheMetrics: {
        hitCount: cacheHits,
        missCount: cacheMisses,
        hitRatio: cacheHitRatio,
      },
      timestamp: new Date().toISOString(),
    };
  } catch (err) {
    log.error({ err }, "failed to build the metrics snapshot");
    return {
      queueMetrics: {},
      sseMetrics: {
        activeConnections: 0,
        connectionsPerProject: {},
      },
      cacheMetrics: {
        hitCount: 0,
        missCount: 0,
        hitRatio: 0,
      },
      timestamp: new Date().toISOString(),
    };
  }
}

/**
 * Structured logging helper.
 *
 * This was a hand-rolled pino: it built `{ timestamp, level, message, ...meta }`
 * and `console.log(JSON.stringify(...))`'d it. Three consequences. The line was
 * emitted through `console.log` whatever the `level` argument said, so the
 * level was a field and never a filter; there was no redaction, so any
 * metadata key was printed verbatim; and once a real logger existed it would
 * have put a SECOND JSON shape on the same stdout stream, which is the one
 * thing a log pipeline cannot cope with.
 *
 * It now delegates. Kept as an exported function rather than deleted because
 * `logSseEvent` and `logCacheOperation` below call it and are used from the
 * SSE route; new code should use `componentLogger()` directly.
 *
 * `logWorkerEvent` was removed rather than kept: its only caller was
 * `createMetricsWrapper` in server/workers/queues.ts, which now emits the same
 * three events through a child logger that also carries `jobId` and `attempt`.
 * Keeping both would have double-logged every job transition.
 */
export function structuredLog(
  level: "info" | "warn" | "error" | "debug",
  message: string,
  metadata: Record<string, unknown> = {},
): void {
  log[level](metadata, message);
}

/**
 * Log SSE event
 */
export function logSseEvent(
  eventType: "connect" | "disconnect" | "message",
  projectId: number,
  metadata: Record<string, unknown> = {},
): void {
  structuredLog("debug", `SSE event: ${eventType}`, {
    projectId,
    eventType,
    ...metadata,
  });
}

/**
 * Log cache operation
 */
export function logCacheOperation(
  operation: "hit" | "miss",
  cacheKey: string,
  durationMs?: number,
): void {
  structuredLog("debug", `Cache operation: ${operation}`, {
    cacheKey,
    operation,
    ...(durationMs && { durationMs }),
  });
}
