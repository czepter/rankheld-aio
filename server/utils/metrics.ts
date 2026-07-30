import { Queue } from "bullmq";

import { getBullConnection, getRedis } from "#server/infra/redis";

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
    console.error(
      `[Metrics] Failed to record worker start for ${queueName}:`,
      err,
    );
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
    console.error(
      `[Metrics] Failed to record worker completion for ${queueName}:`,
      err,
    );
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
    console.error(
      `[Metrics] Failed to record worker failure for ${queueName}:`,
      err,
    );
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
    console.error(
      `[Metrics] Failed to record SSE connection for project ${projectId}:`,
      err,
    );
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
    console.error(
      `[Metrics] Failed to record SSE disconnect for project ${projectId}:`,
      err,
    );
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
    console.error(`[Metrics] Failed to record cache hit for ${cacheKey}:`, err);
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
    console.error(
      `[Metrics] Failed to record cache miss for ${cacheKey}:`,
      err,
    );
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
          console.warn(
            `[Metrics] Could not get depth for queue ${queueName}:`,
            err,
          );
        }
      }
    } catch (err) {
      console.error("[Metrics] Failed to get queue depths:", err);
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
    console.error("[Metrics] Failed to get metrics snapshot:", err);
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
 * Structured logging helper - outputs JSON logs for observability
 */
export function structuredLog(
  level: "info" | "warn" | "error" | "debug",
  message: string,
  metadata: Record<string, unknown> = {},
): void {
  const logEntry = {
    timestamp: new Date().toISOString(),
    level,
    message,
    ...metadata,
  };

  // Output JSON to stdout for log aggregation
  console.log(JSON.stringify(logEntry));
}

/**
 * Log worker event
 */
export function logWorkerEvent(
  queueName: string,
  eventType: "start" | "complete" | "failure",
  metadata: Record<string, unknown> = {},
): void {
  structuredLog("info", `Worker event: ${eventType}`, {
    queueName,
    eventType,
    ...metadata,
  });
}

/**
 * Log SSE event
 */
export function logSseEvent(
  eventType: "connect" | "disconnect" | "message",
  projectId: number,
  metadata: Record<string, unknown> = {},
): void {
  structuredLog("info", `SSE event: ${eventType}`, {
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
