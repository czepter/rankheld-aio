import type { CronSchedule } from "croner";
import { createWorker } from "./queues";
import { processGscBackfill } from "./processors/gsc-backfill";
import { processGscIncremental } from "./processors/gsc-incremental";
import { processPageDiscovery } from "./processors/page-discovery";
import { processRenderingDetection } from "./processors/rendering-detect";
import { processPageStatusCheck } from "./processors/page-status-check";
import { processCwvOnDiscovery } from "./processors/cwv-on-discovery";
import { processCwvScheduled } from "./processors/cwv-scheduled";
import { processT2Derive } from "./processors/t2-derive";
import {
  scheduleDailyPageDiscovery,
  scheduleWeeklyRenderingDetection,
  scheduleMonthlyCloudCwv,
  scheduleMonthlyT2Derivation,
} from "./lib/cron-scheduler";

let cronJobs: CronSchedule[] = [];

export async function startWorkers() {
  console.log("[Workers] Starting BullMQ queue runners...");

  // Create workers for each queue
  createWorker("gsc-backfill", processGscBackfill, 1);

  createWorker("gsc-incremental", processGscIncremental, 4);

  createWorker("page-discovery", processPageDiscovery, 4);

  createWorker("rendering-detect", processRenderingDetection, 4);

  createWorker("page-status-check", processPageStatusCheck, 4);

  createWorker("cwv-on-discovery", processCwvOnDiscovery, 4);

  createWorker("cwv-scheduled", processCwvScheduled, 4);

  createWorker("t2-derive", processT2Derive, 4);

  createWorker(
    "cache-warm",
    async (job) => {
      console.log(`[cacheWarm] Job ${job.id} received`, job.data);
      // TODO: implement
      return { status: "placeholder" };
    },
    4,
  );

  console.log("[Workers] All queue processors registered");

  // Set up cron schedules
  try {
    const pageDiscoveryCron = await scheduleDailyPageDiscovery();
    cronJobs.push(pageDiscoveryCron);
    const renderingDetectCron = await scheduleWeeklyRenderingDetection();
    cronJobs.push(renderingDetectCron);
    const cwvScheduledCron = await scheduleMonthlyCloudCwv();
    cronJobs.push(cwvScheduledCron);
    const t2DeriveCron = await scheduleMonthlyT2Derivation();
    cronJobs.push(t2DeriveCron);
    console.log("[Workers] Cron schedules registered");
  } catch (error) {
    console.error("[Workers] Failed to set up cron schedules:", error);
  }
}

// Cleanup function for graceful shutdown
export function stopCronJobs() {
  for (const job of cronJobs) {
    try {
      job.stop();
    } catch (error) {
      console.error("[Workers] Error stopping cron job:", error);
    }
  }
  cronJobs = [];
}
