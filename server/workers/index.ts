import { queues } from "./queues";
import { processGscBackfill } from "./processors/gsc-backfill";

async function startWorkers() {
  console.log("[Workers] Starting BullMQ queue runners...");

  queues.gscBackfill.process(processGscBackfill);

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
