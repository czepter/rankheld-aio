import { Queue, Worker } from "bullmq";
import { Redis } from "ioredis";
import {
  recordWorkerStart,
  recordWorkerComplete,
  recordWorkerFailure,
  logWorkerEvent,
} from "#server/utils/metrics";

const redis = new Redis(process.env.REDIS_URL || "redis://localhost:6379", {
  maxRetriesPerRequest: null,
});

export const queues = {
  gscBackfill: new Queue("gsc-backfill", { connection: redis }),
  gscIncremental: new Queue("gsc-incremental", { connection: redis }),
  pageDiscovery: new Queue("page-discovery", { connection: redis }),
  renderingDetect: new Queue("rendering-detect", { connection: redis }),
  pageStatusCheck: new Queue("page-status-check", { connection: redis }),
  cwvScheduled: new Queue("cwv-scheduled", { connection: redis }),
  cwvOnDiscovery: new Queue("cwv-on-discovery", { connection: redis }),
  t2Derive: new Queue("t2-derive", { connection: redis }),
  cacheWarm: new Queue("cache-warm", { connection: redis }),
};

export const processorConfig = {
  gscBackfill: { concurrency: 1, name: "gsc-backfill-processor" },
  gscIncremental: { concurrency: 4, name: "gsc-incremental-processor" },
  pageStatusCheck: { concurrency: 4, name: "page-status-processor" },
  t2Derive: { concurrency: 4, name: "t2-derive-processor" },
  cacheWarm: { concurrency: 4, name: "cache-warm-processor" },
};

interface JobWithId {
  data: unknown;
  id?: string;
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

    try {
      // Record job start
      await recordWorkerStart(queueName);
      logWorkerEvent(queueName, "start", { jobId: job.id });

      // Execute processor
      const result = await processor(job);

      // Record completion
      const durationMs = Date.now() - startTime;
      await recordWorkerComplete(queueName, durationMs);
      logWorkerEvent(queueName, "complete", {
        jobId: job.id,
        durationMs,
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
    connection: redis,
    concurrency,
  });
}
