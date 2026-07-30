import { Queue, Worker } from "bullmq";
import {
  recordWorkerStart,
  recordWorkerComplete,
  recordWorkerFailure,
  logWorkerEvent,
} from "#server/utils/metrics";
import { recordWorkerTaskEvent } from "#server/services/observability/worker-task-audit";
import { getBullConnection } from "#server/infra/redis";

/**
 * Building the Queue handles is deferred until something actually touches
 * `queues`.
 *
 * A lazy Redis connection is not enough on its own here: BullMQ's Queue
 * constructor creates a RedisConnection which calls `waitUntilReady()` — so a
 * `new Queue(...)` evaluated at module scope dials Redis at import time no
 * matter how the connection was obtained. This module is imported (directly or
 * transitively) by MCP tools, admin routes, several processors and the cron
 * scheduler, so that made "import a module" mean "open a socket" across most
 * of server/.
 */
function createQueues() {
  const redis = getBullConnection();

  return {
    gscBackfill: new Queue("gsc-backfill", { connection: redis }),
    gscFreshnessProbe: new Queue("gsc-freshness-probe", { connection: redis }),
    gscIncremental: new Queue("gsc-incremental", { connection: redis }),
    pageDiscovery: new Queue("page-discovery", { connection: redis }),
    renderingDetect: new Queue("rendering-detect", { connection: redis }),
    pageStatusCheck: new Queue("page-status-check", { connection: redis }),
    cwvScheduled: new Queue("cwv-scheduled", { connection: redis }),
    cwvOnDiscovery: new Queue("cwv-on-discovery", { connection: redis }),
    unassignedKeywordDerive: new Queue("unassigned-keyword-derive", {
      connection: redis,
    }),
    t2Derive: new Queue("t2-derive", { connection: redis }),
    cacheWarm: new Queue("cache-warm", { connection: redis }),
    // SERP rank tracker (Phase 1). serpEnqueue dedups technical units and dispatches
    // DataForSEO standard tasks; serpDerive rolls raw rankings into per-project
    // snapshots; serpVolume runs monthly; serpReconcile is the postback fallback.
    serpEnqueue: new Queue("serp-enqueue", { connection: redis }),
    serpDerive: new Queue("serp-derive", { connection: redis }),
    serpVolume: new Queue("serp-volume", { connection: redis }),
    serpReconcile: new Queue("serp-reconcile", { connection: redis }),
    dataforseoLocationsSync: new Queue("dataforseo-locations-sync", {
      connection: redis,
    }),
  };
}

type Queues = ReturnType<typeof createQueues>;

let queueInstances: Queues | null = null;

function resolveQueues(): Queues {
  queueInstances ??= createQueues();
  return queueInstances;
}

/**
 * Deliberately a Proxy rather than a `getQueues()` function: fifteen call
 * sites and their test mocks depend on the `queues.someQueue.add(...)` shape,
 * and the admin MCP tool iterates it with `Object.entries(queues)`. The
 * enumeration traps are what make that iteration keep working — a `get`-only
 * Proxy over an empty target reports no keys and `Object.entries` silently
 * returns `[]`.
 */
export const queues: Queues = new Proxy({} as Queues, {
  get: (_target, property) => Reflect.get(resolveQueues(), property),
  has: (_target, property) => Reflect.has(resolveQueues(), property),
  ownKeys: () => Reflect.ownKeys(resolveQueues()),
  getOwnPropertyDescriptor: (_target, property) =>
    Reflect.getOwnPropertyDescriptor(resolveQueues(), property),
});

export const processorConfig = {
  gscBackfill: { concurrency: 1, name: "gsc-backfill-processor" },
  gscFreshnessProbe: {
    concurrency: 4,
    name: "gsc-freshness-probe-processor",
  },
  gscIncremental: { concurrency: 4, name: "gsc-incremental-processor" },
  pageStatusCheck: { concurrency: 4, name: "page-status-processor" },
  unassignedKeywordDerive: {
    concurrency: 1,
    name: "unassigned-keyword-derive-processor",
  },
  t2Derive: { concurrency: 4, name: "t2-derive-processor" },
  cacheWarm: { concurrency: 4, name: "cache-warm-processor" },
};

interface JobWithId {
  data: unknown;
  id?: string;
  attemptsMade?: number;
}

function readNumericField(value: unknown, key: string) {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const field = record[key];
  return typeof field === "number" ? field : null;
}

function readStringField(value: unknown, key: string) {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const field = record[key];
  return typeof field === "string" ? field : null;
}

function buildAuditContext(queueName: string, job: JobWithId) {
  return {
    source: "queue" as const,
    taskName: queueName,
    queueName,
    jobId: job.id ?? null,
    triggeredBy: readStringField(job.data, "triggeredBy"),
    projectId: readNumericField(job.data, "projectId"),
    projectGscPropertyId: readNumericField(job.data, "projectGscPropertyId"),
    pageId: readNumericField(job.data, "pageId"),
    attempts:
      typeof job.attemptsMade === "number" ? job.attemptsMade + 1 : null,
  };
}

function normalizeSummary(result: unknown) {
  if (!result || typeof result !== "object" || Array.isArray(result)) {
    return result ?? null;
  }

  return result;
}

/**
 * Wrap processor with metrics recording
 */
function createMetricsWrapper(
  queueName: string,
  processor: (job: JobWithId) => Promise<unknown>,
) {
  return async (job: JobWithId) => {
    const startTime = Date.now();
    const auditContext = buildAuditContext(queueName, job);

    try {
      // Record job start
      await recordWorkerStart(queueName);
      logWorkerEvent(queueName, "start", { jobId: job.id });
      await recordWorkerTaskEvent({
        ...auditContext,
        eventType: "started",
        status: "running",
      });

      // Execute processor
      const result = await processor(job);

      // Record completion
      const durationMs = Date.now() - startTime;
      await recordWorkerComplete(queueName, durationMs);
      logWorkerEvent(queueName, "complete", {
        jobId: job.id,
        durationMs,
      });
      await recordWorkerTaskEvent({
        ...auditContext,
        eventType: "completed",
        status: "success",
        durationMs,
        summary: normalizeSummary(result),
      });

      return result;
    } catch (error) {
      // Record failure
      const durationMs = Date.now() - startTime;
      await recordWorkerFailure(queueName);
      logWorkerEvent(queueName, "failure", {
        jobId: job.id,
        durationMs,
        error: error instanceof Error ? error.message : String(error),
      });
      await recordWorkerTaskEvent({
        ...auditContext,
        eventType: "failed",
        status: "failure",
        durationMs,
        errorMessage: error instanceof Error ? error.message : String(error),
      });

      throw error;
    }
  };
}

export function createWorker(
  queueName: string,
  processor: (job: JobWithId) => Promise<unknown>,
  concurrency: number = 1,
) {
  const wrappedProcessor = createMetricsWrapper(queueName, processor);

  return new Worker(queueName, wrappedProcessor, {
    connection: getBullConnection(),
    concurrency,
  });
}
