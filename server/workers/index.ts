import { pathToFileURL } from "node:url";
import type { CronSchedule } from "croner";
import type { Worker as BullWorker } from "bullmq";
import { assertServerEnv } from "#server/infra/env";
import { componentLogger } from "#server/infra/logger";
import { flushErrorTracking, initErrorTracking } from "#server/infra/sentry";
import {
  startWorkerHeartbeat,
  stopWorkerHeartbeat,
} from "#server/services/health/worker-heartbeat";
import { createWorker } from "./queues";
import { processGscBackfill } from "./processors/gsc-backfill";
import { processGscFreshnessProbe } from "./processors/gsc-freshness-probe";
import { processGscSiteHealth } from "./processors/gsc-site-health";
import { processGscIncremental } from "./processors/gsc-incremental";
import { processGaBackfill } from "./processors/ga-backfill";
import { processGaIncremental } from "./processors/ga-incremental";
import { processBingSync } from "./processors/bing-sync";
import { processPageDiscovery } from "./processors/page-discovery";
import { processRenderingDetection } from "./processors/rendering-detect";
import { processPageStatusCheck } from "./processors/page-status-check";
import { processCwvOnDiscovery } from "./processors/cwv-on-discovery";
import { processCwvScheduled } from "./processors/cwv-scheduled";
import { processBrandRollup } from "./processors/brand-rollup";
import { processUnassignedKeywordDerive } from "./processors/unassigned-keyword-derive";
import { processT2Derive } from "./processors/t2-derive";
import { processOnpageRollup } from "./processors/onpage-rollup";
import { processRankingSummary } from "./processors/ranking-summary";
import { processRankingAlerts } from "./processors/ranking-alerts";
import { processRecommendations } from "./processors/recommendations";
import { processSearchOpportunities } from "./processors/search-opportunities";
import { processCacheWarm } from "./processors/cache-warm";
import { processSerpEnqueue } from "./processors/serp-enqueue";
import { processSerpCatchUp } from "./processors/serp-catch-up";
import { processSerpVolumeEnqueue } from "./processors/serp-volume-enqueue";
import { processDataForSeoLocationsSync } from "./processors/dataforseo-locations-sync";
import { processSerpReconcile } from "./processors/serp-reconcile";
import { processSerpOwnPositions } from "./processors/serp-own-positions";
import { processSerpPreviewImport } from "./processors/serp-preview-import";
import { processSiteAudit } from "./processors/site-audit";
import { processSiteAuditTick } from "./processors/site-audit-tick";
import { processDailyMaintenance } from "./processors/daily-maintenance";
import { processKeywordMetricsRefresh } from "./processors/keyword-metrics-refresh";
import { processAuditLighthouse } from "./processors/audit-lighthouse";
import { processPageComparison } from "./processors/page-comparison";
import { processIndexNowAutoSubmit } from "./processors/indexnow-auto-submit";
import { processBacklinkArchive } from "./processors/backlink-archive";
import { processDomainWatch } from "./processors/domain-watch";
import { processAccountDelete } from "./processors/account-delete";
import { processAiVisibilityRun } from "./processors/ai-visibility-run";
import { processAiVisibilitySweep } from "./processors/ai-visibility-sweep";
import { MAX_RESUMES, maxConcurrentRuns } from "#server/services/audit/limits";
import {
  scheduleDailyPageDiscovery,
  scheduleGscFreshnessProbe,
  scheduleWeeklyRenderingDetection,
  scheduleMonthlyCloudCwv,
  scheduleMonthlyT2Derivation,
  scheduleDailyOnpageRollup,
  scheduleDailyRankingAlerts,
  scheduleDailyRecommendations,
  scheduleWeeklyRankingSummary,
  scheduleDailySerpTracking,
  scheduleDailySearchVolume,
  scheduleMonthlyDataForSeoLocationsSync,
  scheduleSerpReconcile,
  scheduleSerpCatchUp,
  scheduleDailySiteAuditTick,
  scheduleGscSiteHealth,
  scheduleDailyMaintenance,
  scheduleGaIncremental,
  scheduleBingSync,
  scheduleDailySearchOpportunities,
  scheduleDailyBacklinkArchive,
  scheduleDailyDomainWatch,
  scheduleAccountDeletionSweep,
  scheduleWeeklyAiVisibility,
  scheduleAiVisibilitySweep,
} from "./lib/cron-scheduler";

let cronJobs: CronSchedule[] = [];
let queueWorkers: BullWorker[] = [];

const log = componentLogger("workers");

export async function startWorkers() {
  if (queueWorkers.length > 0) {
    log.warn("queue runners are already registered; startWorkers() is a no-op");
    return;
  }

  log.info("starting BullMQ queue runners");

  // Create workers for each queue
  queueWorkers.push(createWorker("gsc-backfill", processGscBackfill, 1));

  queueWorkers.push(
    createWorker("gsc-freshness-probe", processGscFreshnessProbe, 4),
  );

  queueWorkers.push(createWorker("gsc-incremental", processGscIncremental, 4));

  queueWorkers.push(createWorker("gsc-site-health", processGscSiteHealth, 2));

  queueWorkers.push(createWorker("ga-backfill", processGaBackfill, 1));

  queueWorkers.push(createWorker("ga-incremental", processGaIncremental, 2));

  queueWorkers.push(createWorker("bing-sync", processBingSync, 2));

  queueWorkers.push(createWorker("page-discovery", processPageDiscovery, 4));

  queueWorkers.push(
    createWorker("rendering-detect", processRenderingDetection, 4),
  );

  queueWorkers.push(
    createWorker("page-status-check", processPageStatusCheck, 4),
  );

  queueWorkers.push(createWorker("cwv-on-discovery", processCwvOnDiscovery, 4));

  queueWorkers.push(createWorker("cwv-scheduled", processCwvScheduled, 4));

  queueWorkers.push(
    createWorker(
      "unassigned-keyword-derive",
      processUnassignedKeywordDerive,
      1,
    ),
  );

  queueWorkers.push(createWorker("t2-derive", processT2Derive, 4));

  queueWorkers.push(createWorker("brand-rollup", processBrandRollup, 1));

  queueWorkers.push(createWorker("onpage-rollup", processOnpageRollup, 1));

  queueWorkers.push(createWorker("ranking-summary", processRankingSummary, 1));

  queueWorkers.push(createWorker("ranking-alerts", processRankingAlerts, 1));

  queueWorkers.push(createWorker("recommendations", processRecommendations, 2));

  queueWorkers.push(
    createWorker("search-opportunities", processSearchOpportunities, 2),
  );

  queueWorkers.push(createWorker("cache-warm", processCacheWarm, 4));

  queueWorkers.push(createWorker("serp-enqueue", processSerpEnqueue, 2));

  queueWorkers.push(createWorker("serp-catch-up", processSerpCatchUp, 1));

  queueWorkers.push(createWorker("serp-volume", processSerpVolumeEnqueue, 2));

  queueWorkers.push(
    createWorker(
      "dataforseo-locations-sync",
      processDataForSeoLocationsSync,
      1,
    ),
  );

  queueWorkers.push(createWorker("serp-reconcile", processSerpReconcile, 1));

  queueWorkers.push(
    createWorker("serp-own-positions", processSerpOwnPositions, 1),
  );

  queueWorkers.push(
    createWorker("serp-preview-import", processSerpPreviewImport, 2),
  );

  queueWorkers.push();

  // A run counts its own resumes, so BullMQ must keep redelivering it.
  queueWorkers.push(
    createWorker("site-audit", processSiteAudit, maxConcurrentRuns(), {
      maxStalledCount: MAX_RESUMES + 3,
    }),
  );

  queueWorkers.push(createWorker("site-audit-tick", processSiteAuditTick, 1));

  queueWorkers.push(
    createWorker("keyword-metrics-refresh", processKeywordMetricsRefresh, 2),
  );

  queueWorkers.push(createWorker("maintenance", processDailyMaintenance, 1));
  // One at a time, like every browser call of this worker (one browser slot).
  queueWorkers.push(
    createWorker("audit-lighthouse", processAuditLighthouse, 1),
  );
  queueWorkers.push(createWorker("page-comparison", processPageComparison, 1));

  queueWorkers.push(
    createWorker("indexnow-auto-submit", processIndexNowAutoSubmit, 1),
  );

  queueWorkers.push(
    createWorker("backlink-archive", processBacklinkArchive, 2),
  );
  queueWorkers.push(createWorker("domain-watch", processDomainWatch, 2));
  queueWorkers.push(createWorker("account-delete", processAccountDelete, 1));
  queueWorkers.push(
    createWorker("ai-visibility-run", processAiVisibilityRun, 2),
  );
  queueWorkers.push(
    createWorker("ai-visibility-sweep", processAiVisibilitySweep, 1),
  );

  log.info({ workers: queueWorkers.length }, "queue processors registered");

  // Set up cron schedules
  try {
    const pageDiscoveryCron = await scheduleDailyPageDiscovery();
    cronJobs.push(pageDiscoveryCron);
    const gscFreshnessProbeCron = await scheduleGscFreshnessProbe();
    cronJobs.push(gscFreshnessProbeCron);
    const renderingDetectCron = await scheduleWeeklyRenderingDetection();
    cronJobs.push(renderingDetectCron);
    const cwvScheduledCron = await scheduleMonthlyCloudCwv();
    cronJobs.push(cwvScheduledCron);
    const t2DeriveCron = await scheduleMonthlyT2Derivation();
    cronJobs.push(t2DeriveCron);
    const onpageRollupCron = await scheduleDailyOnpageRollup();
    cronJobs.push(onpageRollupCron);
    const serpTrackingCron = await scheduleDailySerpTracking();
    cronJobs.push(serpTrackingCron);
    const serpCatchUpCron = await scheduleSerpCatchUp();
    cronJobs.push(serpCatchUpCron);
    const searchVolumeCron = await scheduleDailySearchVolume();
    cronJobs.push(searchVolumeCron);
    const dataforseoLocationsSyncCron =
      await scheduleMonthlyDataForSeoLocationsSync();
    cronJobs.push(dataforseoLocationsSyncCron);
    const serpReconcileCron = await scheduleSerpReconcile();
    cronJobs.push(serpReconcileCron);
    const rankingAlertsCron = await scheduleDailyRankingAlerts();
    cronJobs.push(rankingAlertsCron);
    const recommendationsCron = await scheduleDailyRecommendations();
    cronJobs.push(recommendationsCron);
    const rankingSummaryCron = await scheduleWeeklyRankingSummary();
    cronJobs.push(rankingSummaryCron);
    const siteAuditCron = await scheduleDailySiteAuditTick();
    cronJobs.push(siteAuditCron);
    const gscSiteHealthCron = await scheduleGscSiteHealth();
    cronJobs.push(gscSiteHealthCron);
    const maintenanceCron = await scheduleDailyMaintenance();
    cronJobs.push(maintenanceCron);
    const gaIncrementalCron = await scheduleGaIncremental();
    cronJobs.push(gaIncrementalCron);
    const bingSyncCron = await scheduleBingSync();
    cronJobs.push(bingSyncCron);
    const searchOpportunitiesCron = await scheduleDailySearchOpportunities();
    cronJobs.push(searchOpportunitiesCron);
    const backlinkArchiveCron = await scheduleDailyBacklinkArchive();
    cronJobs.push(backlinkArchiveCron);
    const domainWatchCron = await scheduleDailyDomainWatch();
    cronJobs.push(domainWatchCron);
    const accountDeletionSweepCron = await scheduleAccountDeletionSweep();
    cronJobs.push(accountDeletionSweepCron);
    const aiVisibilityCron = await scheduleWeeklyAiVisibility();
    cronJobs.push(aiVisibilityCron);
    const aiVisibilitySweepCron = await scheduleAiVisibilitySweep();
    cronJobs.push(aiVisibilitySweepCron);
    log.info({ schedules: cronJobs.length }, "cron schedules registered");
  } catch (error) {
    log.error({ err: error }, "failed to set up cron schedules");
  }
}

// Cleanup function for graceful shutdown
export function stopCronJobs() {
  for (const job of cronJobs) {
    try {
      job.stop();
    } catch (error) {
      log.error({ err: error }, "failed to stop a cron job");
    }
  }
  cronJobs = [];
}

export async function stopWorkers() {
  stopCronJobs();

  const workers = queueWorkers;
  queueWorkers = [];

  await Promise.all(
    workers.map(async (worker) => {
      try {
        // A crawl takes hours: leave it, and the next process resumes it.
        await worker.close(worker.name === "site-audit");
      } catch (error) {
        log.error({ err: error }, "failed to close a worker");
      }
    }),
  );
}

async function runWorkerProcess() {
  try {
    // Before anything opens a connection. The worker process does not go
    // through Nitro, so the plugin in server/plugins/00-validate-env.ts never
    // runs here — this is the workers' half of the same fail-fast check.
    // Deliberately inside runWorkerProcess() rather than at module scope, so
    // that merely importing this module (tests, the admin MCP tools) stays
    // side-effect free.
    assertServerEnv("worker");

    // After env validation (it reads SENTRY_DSN), before anything that can
    // fail. Resolves immediately to false when no DSN is set — see
    // server/infra/sentry.ts.
    await initErrorTracking("worker");

    await startWorkers();

    // Liveness publishing lives here, in the process entry point, and not in
    // startWorkers(): startWorkers() is also reachable from tests, and a
    // module-level timer that dials Redis on import is the exact pattern
    // server/infra/redis.ts was written to remove.
    await startWorkerHeartbeat();
  } catch (error) {
    log.error({ err: error }, "worker process failed to start");
    process.exitCode = 1;
    return;
  }

  const shutdown = async (signal: NodeJS.Signals) => {
    log.info({ signal }, "shutting down");
    // Before draining: stop claiming to be alive as soon as we know we are
    // going away, so a rolling deploy does not report a worker that is in the
    // middle of shutting down as available.
    await stopWorkerHeartbeat();
    await stopWorkers();
    await flushErrorTracking();
    process.exit(0);
  };

  process.on("SIGTERM", () => {
    void shutdown("SIGTERM");
  });
  process.on("SIGINT", () => {
    void shutdown("SIGINT");
  });
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  void runWorkerProcess();
}
