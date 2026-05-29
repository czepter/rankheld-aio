import { queues } from "./queues";

async function startWorkers() {
  console.log("[Workers] Starting BullMQ queue runners...");

  // Placeholder processors (will be implemented in later tasks)
  queues.gscBackfill.process(async (job) => {
    console.log(`[gscBackfill] Job ${job.id} received`, job.data);
    // TODO: implement
    return { status: "placeholder" };
  });

  queues.gscIncremental.process(async (job) => {
    console.log(`[gscIncremental] Job ${job.id} received`, job.data);
    // TODO: implement
    return { status: "placeholder" };
  });

  queues.pageDiscovery.process(async (job) => {
    console.log(`[pageDiscovery] Job ${job.id} received`, job.data);
    // TODO: implement
    return { status: "placeholder" };
  });

  queues.pageStatusCheck.process(async (job) => {
    console.log(`[pageStatusCheck] Job ${job.id} received`, job.data);
    // TODO: implement
    return { status: "placeholder" };
  });

  queues.t2Derive.process(async (job) => {
    console.log(`[t2Derive] Job ${job.id} received`, job.data);
    // TODO: implement
    return { status: "placeholder" };
  });

  queues.cacheWarm.process(async (job) => {
    console.log(`[cacheWarm] Job ${job.id} received`, job.data);
    // TODO: implement
    return { status: "placeholder" };
  });

  console.log("[Workers] All queue processors registered");
}

startWorkers().catch(console.error);
