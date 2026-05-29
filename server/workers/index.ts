import { createWorker } from "./queues";
import { processGscBackfill } from "./processors/gsc-backfill";

export async function startWorkers() {
  console.log("[Workers] Starting BullMQ queue runners...");

  // Create workers for each queue
  createWorker("gsc-backfill", processGscBackfill, 1);

  createWorker("gsc-incremental", async (job) => {
    console.log(`[gscIncremental] Job ${job.id} received`, job.data);
    // TODO: implement
    return { status: "placeholder" };
  }, 4);

  createWorker("page-discovery", async (job) => {
    console.log(`[pageDiscovery] Job ${job.id} received`, job.data);
    // TODO: implement
    return { status: "placeholder" };
  }, 4);

  createWorker("page-status-check", async (job) => {
    console.log(`[pageStatusCheck] Job ${job.id} received`, job.data);
    // TODO: implement
    return { status: "placeholder" };
  }, 4);

  createWorker("t2-derive", async (job) => {
    console.log(`[t2Derive] Job ${job.id} received`, job.data);
    // TODO: implement
    return { status: "placeholder" };
  }, 4);

  createWorker("cache-warm", async (job) => {
    console.log(`[cacheWarm] Job ${job.id} received`, job.data);
    // TODO: implement
    return { status: "placeholder" };
  }, 4);

  console.log("[Workers] All queue processors registered");
}
