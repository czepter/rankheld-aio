import { Queue, Worker } from "bullmq";
import { Redis } from "ioredis";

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

export function createWorker(
  queueName: string,
  processor: (job: { data: unknown }) => Promise<unknown>,
  concurrency: number = 1,
) {
  return new Worker(queueName, processor, {
    connection: redis,
    concurrency,
  });
}
