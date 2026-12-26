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

export type WorkerProfile = "all" | "core" | "browser";

/**
 * Queues that require Browserless / Lighthouse browser slots.
 * Isolated so deployments can run a dedicated `WORKER_PROFILE=browser` worker
 * alongside a `WORKER_PROFILE=core` worker without contending for browser slots
 * or duplicating cron schedules.
 */
export const BROWSER_WORKER_QUEUES: ReadonlySet<string> = new Set([
  "cwv-on-discovery",
  "cwv-scheduled",
  "audit-lighthouse",
  "rendering-detect",
  "page-comparison",
]);

export function resolveWorkerProfile(raw?: string): WorkerProfile {
  const normalized = raw?.trim();
  if (!normalized) {
    return "all";
  }
  if (
    normalized === "all" ||
    normalized === "core" ||
    normalized === "browser"
  ) {
    return normalized;
  }
  throw new Error(
    `Invalid WORKER_PROFILE "${raw}": expected "all", "core", or "browser"`,
  );
}

export function isQueueEnabledForProfile(
  queueName: string,
  profile: WorkerProfile,
): boolean {
  if (profile === "all") return true;
  const isBrowserQueue = BROWSER_WORKER_QUEUES.has(queueName);
  return profile === "browser" ? isBrowserQueue : !isBrowserQueue;
}

export async function startWorkers() {
  if (queueWorkers.length > 0) {
    log.warn("queue runners are already registered; startWorkers() is a no-op");
    return;
  }

  const profile = resolveWorkerProfile(process.env.WORKER_PROFILE);

  log.info({ profile }, "starting BullMQ queue runners");

  const register = (
    queueName: string,
    processor: Parameters<typeof createWorker>[1],
    concurrency: number,
    options?: Parameters<typeof createWorker>[3],
  ) => {
    if (!isQueueEnabledForProfile(queueName, profile)) return;
    queueWorkers.push(
      options === undefined
        ? createWorker(queueName, processor, concurrency)
        : createWorker(queueName, processor, concurrency, options),
    );
  };

  // Create workers for each enabled queue
  register("gsc-backfill", processGscBackfill, 1);

  register("gsc-freshness-probe", processGscFreshnessProbe, 4);

  register("gsc-incremental", processGscIncremental, 4);

  register("gsc-site-health", processGscSiteHealth, 2);

  register("ga-backfill", processGaBackfill, 1);

  register("ga-incremental", processGaIncremental, 2);

  register("bing-sync", processBingSync, 2);

  register("page-discovery", processPageDiscovery, 4);

  register("rendering-detect", processRenderingDetection, 4);

  register("page-status-check", processPageStatusCheck, 4);

  register("cwv-on-discovery", processCwvOnDiscovery, 4);

  register("cwv-scheduled", processCwvScheduled, 4);

  register("unassigned-keyword-derive", processUnassignedKeywordDerive, 1);

  register("t2-derive", processT2Derive, 4);

  register("brand-rollup", processBrandRollup, 1);

  register("onpage-rollup", processOnpageRollup, 1);

  register("ranking-summary", processRankingSummary, 1);

  register("ranking-alerts", processRankingAlerts, 1);

  register("recommendations", processRecommendations, 2);

  register("search-opportunities", processSearchOpportunities, 2);

  register("cache-warm", processCacheWarm, 4);

  register("serp-enqueue", processSerpEnqueue, 2);

  register("serp-catch-up", processSerpCatchUp, 1);

  register("serp-volume", processSerpVolumeEnqueue, 2);

  register("dataforseo-locations-sync", processDataForSeoLocationsSync, 1);

  register("serp-reconcile", processSerpReconcile, 1);

  register("serp-own-positions", processSerpOwnPositions, 1);

  register("serp-preview-import", processSerpPreviewImport, 2);

  // A run counts its own resumes, so BullMQ must keep redelivering it.
  register("site-audit", processSiteAudit, maxConcurrentRuns(), {
    maxStalledCount: MAX_RESUMES + 3,
  });

  register("site-audit-tick", processSiteAuditTick, 1);

  register("keyword-metrics-refresh", processKeywordMetricsRefresh, 2);

  register("maintenance", processDailyMaintenance, 1);
  // One at a time, like every browser call of this worker (one browser slot).
  register("audit-lighthouse", processAuditLighthouse, 1);
  register("page-comparison", processPageComparison, 1);

  register("indexnow-auto-submit", processIndexNowAutoSubmit, 1);

  register("backlink-archive", processBacklinkArchive, 2);
  register("domain-watch", processDomainWatch, 2);
  register("account-delete", processAccountDelete, 1);
  register("ai-visibility-run", processAiVisibilityRun, 2);
  register("ai-visibility-sweep", processAiVisibilitySweep, 1);

  log.info(
    { profile, workers: queueWorkers.length },
    "queue processors registered",
  );

  // Browser workers skip cron registration so deploying `core` + `browser`
  // side by side never duplicates scheduled job enqueues.
  if (profile === "browser") {
    log.info(
      { profile },
      "skipping cron schedule registration for browser worker profile",
    );
    return;
  }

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
