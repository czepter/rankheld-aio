import { getAiVisibilityAccess } from "#server/services/ai-visibility/gate";
import { hasActiveAiVisibilitySweepWork } from "#server/services/ai-visibility/sweep";
import { isDataForSeoConfigured } from "#server/infra/provider/dataforseo-http";
import { gateOfSource } from "#server/services/analytics/gate";
import {
  requeueGaBackfill,
  shouldRequeueBackfill,
} from "#server/services/analytics/jobs";
import type { Cron as CronSchedule } from "croner";
import { Cron } from "croner";
import {
  listAllProjects,
  listBingSitesForSync,
  listGaPropertiesForSync,
  listGscPropertiesWithConnection,
} from "#server/services/scheduling/fanout";
import { queues } from "../queues";
import { enqueueStaleAccountDeletions } from "#server/services/admin/account-deletion-queue";
import { pruneAllAbandonedBingConnections } from "#server/services/bing/prune";
import { enqueueBingSync } from "#server/utils/bing-sync";
import { gscSiteHealthJobId } from "#server/services/gsc/site-health-job";
import { recordWorkerTaskEvent } from "#server/services/observability/worker-task-audit";
import { componentLogger } from "#server/infra/logger";
import { SERP_CATCH_UP_CRON } from "#server/services/serp/catch-up";

const ACCOUNT_DELETION_SWEEP_CRON = "*/15 * * * *";
const CRON_OPTIONS = { timezone: "UTC" } as const;
const DAILY_PAGE_DISCOVERY_CRON = "0 2 * * *";
const DAILY_SITE_AUDIT_CRON = "30 0 * * *";
const GSC_FRESHNESS_PROBE_CRON = "0 */3 * * *";
const WEEKLY_RENDERING_DETECTION_CRON = "0 3 * * 0";
const MONTHLY_CWV_CRON = "0 3 1 * *";
const MONTHLY_T2_DERIVATION_CRON = "0 0 1 * *";
const DAILY_SERP_TRACKING_CRON = "0 4 * * *";
const DAILY_SEARCH_VOLUME_CRON = "0 6 * * *";
// 05:30 UTC: after the 02:00 page-discovery crawl and the status checks it
// enqueues, before the 06:00 search-volume pass. A crawl still running at this
// point lands in the NEXT day's row — accepted, and the reason this is a
// schedule rather than a hook on the per-page crawl jobs.
const DAILY_ONPAGE_ROLLUP_CRON = "30 5 * * *";
const MONTHLY_DATAFORSEO_LOCATIONS_SYNC_CRON = "0 5 1 * *";
const SERP_RECONCILE_CRON = "*/30 * * * *";
// 06:15 UTC: after the 04:00 SERP dispatch and the postbacks that follow it,
// and before the 06:00 volume pass has had time to matter. Results still in
// flight at this point are alerted on tomorrow — accepted, because DataForSEO
// delivers by postback and there is no "the run finished" moment to hook.
const DAILY_RANKING_ALERTS_CRON = "15 6 * * *";
// 06:40 UTC: after the 06:00 search volume pass and the 06:15 ranking alerts,
// before the Monday 07:00 ranking summary that quotes the result.
const DAILY_RECOMMENDATIONS_CRON = "40 6 * * *";
// Monday 07:00 UTC, reporting the Monday-to-Sunday week that just ended.
const WEEKLY_RANKING_SUMMARY_CRON = "0 7 * * 1";
// 04:30 UTC: analytics numbers for the previous day are mostly complete by
// then, and the search opportunities job (RANKH-66, 06:50) reads the result.
const GA_INCREMENTAL_CRON = "30 4 * * *";
// 04:15 UTC: Bing publishes its weekly numbers during the week; this is the
// quiet slot between the 04:00 SERP dispatch and the 04:30 analytics sync.
export const BING_SYNC_CRON = "15 4 * * *";
// 06:50 UTC: after the analytics sync (04:30), the ranking alerts (06:15) and
// the recommendations (06:40), so the ranking reads fully synced data.
const SEARCH_OPPORTUNITIES_CRON = "50 6 * * *";
/** After page discovery at 02:00, so new pages are inspected on day one. */
const GSC_SITE_HEALTH_CRON = "30 3 * * *";
/** Cache and ledger housekeeping, before the 04:00 SERP dispatch writes new rows. */
const DAILY_MAINTENANCE_CRON = "30 3 * * *";
/** Own-domain backlink snapshots (RANKH-54): after the 04:00 SERP dispatch started, in its own slot. */
const DAILY_BACKLINK_ARCHIVE_CRON = "30 4 * * *";
/** Watched domains that are due (RANKH-88), after the backlink snapshots. */
const DAILY_DOMAIN_WATCH_CRON = "0 5 * * *";
/** AI visibility (RANKH-110): Monday, before the 04:00 SERP dispatch. */
const WEEKLY_AI_VISIBILITY_CRON = "30 2 * * 1";
/** Fetching the queued answers of the AI engines. */
const AI_VISIBILITY_SWEEP_CRON = "*/5 * * * *";

/**
 * One logger per schedule, bound to the task name and the cron expression.
 *
 * Every line this module emitted was prefixed `[Cron]` and named its task in
 * prose ("Queued monthly CWV run for project 12"), which meant answering "did
 * the CWV cron run last night, and how many did it queue" required reading and
 * parsing English. As bindings, `taskName` and `cronExpression` are on every
 * line of a run — including the per-item ones inside the fan-out loop — so one
 * run is a filter rather than a search.
 *
 * The old "Setting up X schedule" / "X schedule activated" pair is now one
 * line: they were logged three statements apart with nothing between them that
 * could fail, so the first never carried information the second did not.
 */
const cronLog = componentLogger("cron");

function scheduleLogger(taskName: string, cronExpression: string) {
  return cronLog.child({ taskName, cronExpression });
}

/**
 * A schedule that enqueues exactly ONE fan-out job and records the audit pair
 * around it.
 *
 * The schedules above each spell this out by hand, which is ~45 lines apiece
 * of identical try/catch and event bookkeeping. New schedules of this shape
 * go through here instead; the existing ones are left alone because their
 * characterization tests pin the exact events they emit.
 */
async function scheduleSingleFanoutJob({
  taskName,
  cronExpression,
  triggeredBy,
  queue,
  jobPrefix,
}: {
  taskName: string;
  cronExpression: string;
  triggeredBy: string;
  queue: { add: (name: string, data: unknown) => Promise<unknown> };
  jobPrefix: string;
}) {
  const log = scheduleLogger(taskName, cronExpression);

  const cron = new Cron(cronExpression, CRON_OPTIONS, async () => {
    log.info("cron trigger fired");
    await recordWorkerTaskEvent({
      source: "cron",
      eventType: "scheduled",
      taskName,
      cronExpression,
      triggeredBy,
      status: "running",
    });

    try {
      const jobId = `${jobPrefix}-cron-${Date.now()}`;
      await queue.add(jobId, { triggeredBy });
      await recordWorkerTaskEvent({
        source: "cron",
        eventType: "completed",
        taskName,
        cronExpression,
        triggeredBy,
        status: "success",
        summary: { queued: 1 },
      });
      log.info({ jobId }, "queued fan-out job");
    } catch (error) {
      log.error({ err: error }, "cron trigger failed");
      await recordWorkerTaskEvent({
        source: "cron",
        eventType: "failed",
        taskName,
        cronExpression,
        triggeredBy,
        status: "failure",
        errorMessage: error instanceof Error ? error.message : String(error),
      });
    }
  });

  log.info("cron schedule activated");
  return cron;
}

/** Due audit schedules, and runs that lost their worker. */
export async function scheduleDailySiteAuditTick() {
  return scheduleSingleFanoutJob({
    taskName: "daily-site-audit-tick",
    cronExpression: DAILY_SITE_AUDIT_CRON,
    triggeredBy: "daily-cron",
    queue: queues.siteAuditTick,
    jobPrefix: "site-audit-tick",
  });
}

/** Nightly ranking alerts for every project. */
export async function scheduleDailyRankingAlerts() {
  return scheduleSingleFanoutJob({
    taskName: "daily-ranking-alerts",
    cronExpression: DAILY_RANKING_ALERTS_CRON,
    triggeredBy: "daily-cron",
    queue: queues.rankingAlerts,
    jobPrefix: "ranking-alerts",
  });
}

/** Expired provider cache rows and old ledger entries. */
export async function scheduleDailyMaintenance() {
  return scheduleSingleFanoutJob({
    taskName: "daily-maintenance",
    cronExpression: DAILY_MAINTENANCE_CRON,
    triggeredBy: "daily-cron",
    queue: queues.maintenance,
    jobPrefix: "maintenance",
  });
}

/** Starts the due backlink snapshots of projects that switched the archive on. */
export async function scheduleDailyBacklinkArchive() {
  return scheduleSingleFanoutJob({
    taskName: "daily-backlink-archive",
    cronExpression: DAILY_BACKLINK_ARCHIVE_CRON,
    triggeredBy: "daily-cron",
    queue: queues.backlinkArchive,
    jobPrefix: "backlink-archive",
  });
}

/** Reads the watched domains that are due. */
export async function scheduleDailyDomainWatch() {
  return scheduleSingleFanoutJob({
    taskName: "daily-domain-watch",
    cronExpression: DAILY_DOMAIN_WATCH_CRON,
    triggeredBy: "daily-cron",
    queue: queues.domainWatch,
    jobPrefix: "domain-watch",
  });
}

/** Asks the AI engines the questions of every project that switched it on. */
export async function scheduleWeeklyAiVisibility() {
  return scheduleSingleFanoutJob({
    taskName: "weekly-ai-visibility",
    cronExpression: WEEKLY_AI_VISIBILITY_CRON,
    triggeredBy: "weekly-cron",
    queue: queues.aiVisibilityRun,
    jobPrefix: "ai-visibility",
  });
}

/**
 * Queues nothing while the access tier is off or when no result is pending and
 * no run is open. No audit events of its own: the queue's job events already
 * record what runs every few minutes.
 */
export async function scheduleAiVisibilitySweep() {
  const log = scheduleLogger("ai-visibility-sweep", AI_VISIBILITY_SWEEP_CRON);
  const cron = new Cron(AI_VISIBILITY_SWEEP_CRON, CRON_OPTIONS, async () => {
    try {
      if ((await getAiVisibilityAccess()) === "off") return;
      if (!(await hasActiveAiVisibilitySweepWork())) return;
      const jobId = `ai-visibility-sweep-cron-${Date.now()}`;
      await queues.aiVisibilitySweep.add(jobId, {
        triggeredBy: "five-minute-cron",
      });
    } catch (error) {
      log.error({ err: error }, "cron trigger failed");
    }
  });
  log.info("cron schedule activated");
  return cron;
}

/** Nightly "Maßnahmen" computation for every project. */
export async function scheduleDailyRecommendations() {
  return scheduleSingleFanoutJob({
    taskName: "daily-recommendations",
    cronExpression: DAILY_RECOMMENDATIONS_CRON,
    triggeredBy: "daily-cron",
    queue: queues.recommendations,
    jobPrefix: "recommendations",
  });
}

/** Nightly page-level search opportunities (RANKH-66) for projects with analytics. */
export async function scheduleDailySearchOpportunities() {
  return scheduleSingleFanoutJob({
    taskName: "daily-search-opportunities",
    cronExpression: SEARCH_OPPORTUNITIES_CRON,
    triggeredBy: "daily-cron",
    queue: queues.searchOpportunities,
    jobPrefix: "search-opportunities",
  });
}

/** Monday morning ranking report for every project. */
export async function scheduleWeeklyRankingSummary() {
  return scheduleSingleFanoutJob({
    taskName: "weekly-ranking-summary",
    cronExpression: WEEKLY_RANKING_SUMMARY_CRON,
    triggeredBy: "weekly-cron",
    queue: queues.rankingSummary,
    jobPrefix: "ranking-summary",
  });
}

/**
 * Schedule the daily OnPage rollup — one `onpage_daily` row per project, which
 * is the only source the OnPage board's Verlauf chart has.
 */
export async function scheduleDailyOnpageRollup() {
  const log = scheduleLogger("daily-onpage-rollup", DAILY_ONPAGE_ROLLUP_CRON);

  const cron = new Cron(DAILY_ONPAGE_ROLLUP_CRON, CRON_OPTIONS, async () => {
    log.info("cron trigger fired");
    await recordWorkerTaskEvent({
      source: "cron",
      eventType: "scheduled",
      taskName: "daily-onpage-rollup",
      cronExpression: DAILY_ONPAGE_ROLLUP_CRON,
      triggeredBy: "daily-cron",
      status: "running",
    });

    try {
      const jobId = `onpage-rollup-cron-${Date.now()}`;
      await queues.onpageRollup.add(jobId, { triggeredBy: "daily-cron" });
      await recordWorkerTaskEvent({
        source: "cron",
        eventType: "completed",
        taskName: "daily-onpage-rollup",
        cronExpression: DAILY_ONPAGE_ROLLUP_CRON,
        triggeredBy: "daily-cron",
        status: "success",
      });
      log.info({ jobId }, "queued onpage rollup");
    } catch (error) {
      log.error({ err: error }, "failed to queue onpage rollup");
      await recordWorkerTaskEvent({
        source: "cron",
        eventType: "failed",
        taskName: "daily-onpage-rollup",
        cronExpression: DAILY_ONPAGE_ROLLUP_CRON,
        triggeredBy: "daily-cron",
        status: "failure",
        errorMessage: error instanceof Error ? error.message : String(error),
      });
    }
  });

  log.info("schedule registered");

  return cron;
}

/**
 * Schedule a daily SERP tracking pass. Enqueues one job that fans out to all
 * active technical keyword units (deduplicated) at 4 AM UTC.
 */
export async function scheduleDailySerpTracking() {
  const log = scheduleLogger("daily-serp-tracking", DAILY_SERP_TRACKING_CRON);

  const cron = new Cron(DAILY_SERP_TRACKING_CRON, CRON_OPTIONS, async () => {
    log.info("cron trigger fired");
    await recordWorkerTaskEvent({
      source: "cron",
      eventType: "scheduled",
      taskName: "daily-serp-tracking",
      cronExpression: DAILY_SERP_TRACKING_CRON,
      triggeredBy: "daily-cron",
      status: "running",
    });

    try {
      const jobId = `serp-enqueue-cron-${Date.now()}`;
      await queues.serpEnqueue.add(jobId, { triggeredBy: "daily-cron" });
      await recordWorkerTaskEvent({
        source: "cron",
        eventType: "completed",
        taskName: "daily-serp-tracking",
        cronExpression: DAILY_SERP_TRACKING_CRON,
        triggeredBy: "daily-cron",
        status: "success",
        summary: { queued: 1 },
      });
    } catch (error) {
      log.error({ err: error }, "cron trigger failed");
      await recordWorkerTaskEvent({
        source: "cron",
        eventType: "failed",
        taskName: "daily-serp-tracking",
        cronExpression: DAILY_SERP_TRACKING_CRON,
        triggeredBy: "daily-cron",
        status: "failure",
        errorMessage: error instanceof Error ? error.message : String(error),
      });
    }
  });

  log.info("cron schedule activated");
  return cron;
}

/**
 * Same-day catch-up of the daily SERP run (RANKH-161): hourly from 05:30 to
 * 20:30 UTC, one job that posts the due units the daily run left without a
 * task. The job does nothing when none are open. See
 * server/services/serp/catch-up.ts for the window and the operator mail.
 */
export async function scheduleSerpCatchUp() {
  return scheduleSingleFanoutJob({
    taskName: "serp-catch-up",
    cronExpression: SERP_CATCH_UP_CRON,
    triggeredBy: "hourly-cron",
    queue: queues.serpCatchUp,
    jobPrefix: "serp-catch-up",
  });
}

/**
 * Fallback import sweep for tasks DataForSEO completed but never
 * successfully postbacked. Every 30 minutes.
 */
export async function scheduleSerpReconcile() {
  const log = scheduleLogger("serp-reconcile", SERP_RECONCILE_CRON);

  const cron = new Cron(SERP_RECONCILE_CRON, CRON_OPTIONS, async () => {
    if (!isDataForSeoConfigured()) {
      log.debug("DataForSEO not configured; skipping serp-reconcile");
      return;
    }

    log.info("cron trigger fired");
    await recordWorkerTaskEvent({
      source: "cron",
      eventType: "scheduled",
      taskName: "serp-reconcile",
      cronExpression: SERP_RECONCILE_CRON,
      triggeredBy: "thirty-minute-cron",
      status: "running",
    });

    try {
      const jobId = `serp-reconcile-cron-${Date.now()}`;
      await queues.serpReconcile.add(jobId, {
        triggeredBy: "thirty-minute-cron",
      });
      await recordWorkerTaskEvent({
        source: "cron",
        eventType: "completed",
        taskName: "serp-reconcile",
        cronExpression: SERP_RECONCILE_CRON,
        triggeredBy: "thirty-minute-cron",
        status: "success",
        summary: { queued: 1 },
      });
    } catch (error) {
      log.error({ err: error }, "cron trigger failed");
      await recordWorkerTaskEvent({
        source: "cron",
        eventType: "failed",
        taskName: "serp-reconcile",
        cronExpression: SERP_RECONCILE_CRON,
        triggeredBy: "thirty-minute-cron",
        status: "failure",
        errorMessage: error instanceof Error ? error.message : String(error),
      });
    }
  });

  log.info("cron schedule activated");
  return cron;
}

/**
 * Schedule a daily search-volume pass (6 AM UTC). Enqueues one job that fans out
 * to all active keyword triples missing current-month volume (the processor's
 * month-guard bounds cost).
 */
export async function scheduleDailySearchVolume() {
  const log = scheduleLogger("daily-search-volume", DAILY_SEARCH_VOLUME_CRON);

  const cron = new Cron(DAILY_SEARCH_VOLUME_CRON, CRON_OPTIONS, async () => {
    log.info("cron trigger fired");
    await recordWorkerTaskEvent({
      source: "cron",
      eventType: "scheduled",
      taskName: "daily-search-volume",
      cronExpression: DAILY_SEARCH_VOLUME_CRON,
      triggeredBy: "daily-cron",
      status: "running",
    });

    try {
      const jobId = `serp-volume-enqueue-cron-${Date.now()}`;
      await queues.serpVolume.add(jobId, { triggeredBy: "daily-cron" });
      await recordWorkerTaskEvent({
        source: "cron",
        eventType: "completed",
        taskName: "daily-search-volume",
        cronExpression: DAILY_SEARCH_VOLUME_CRON,
        triggeredBy: "daily-cron",
        status: "success",
        summary: { queued: 1 },
      });
    } catch (error) {
      log.error({ err: error }, "cron trigger failed");
      await recordWorkerTaskEvent({
        source: "cron",
        eventType: "failed",
        taskName: "daily-search-volume",
        cronExpression: DAILY_SEARCH_VOLUME_CRON,
        triggeredBy: "daily-cron",
        status: "failure",
        errorMessage: error instanceof Error ? error.message : String(error),
      });
    }
  });

  log.info("cron schedule activated");
  return cron;
}

/**
 * Monthly refresh of the cached DataForSEO location/language reference lists
 * (1st of month, 5 AM UTC). These barely change; monthly is a self-healing
 * safety net alongside the admin-manual trigger.
 */
export async function scheduleMonthlyDataForSeoLocationsSync() {
  const log = scheduleLogger(
    "monthly-dataforseo-locations-sync",
    MONTHLY_DATAFORSEO_LOCATIONS_SYNC_CRON,
  );

  const cron = new Cron(
    MONTHLY_DATAFORSEO_LOCATIONS_SYNC_CRON,
    CRON_OPTIONS,
    async () => {
      log.info("cron trigger fired");
      await recordWorkerTaskEvent({
        source: "cron",
        eventType: "scheduled",
        taskName: "monthly-dataforseo-locations-sync",
        cronExpression: MONTHLY_DATAFORSEO_LOCATIONS_SYNC_CRON,
        triggeredBy: "monthly-cron",
        status: "running",
      });

      try {
        const jobId = `dataforseo-locations-sync-cron-${Date.now()}`;
        await queues.dataforseoLocationsSync.add(jobId, {
          triggeredBy: "monthly-cron",
        });
        await recordWorkerTaskEvent({
          source: "cron",
          eventType: "completed",
          taskName: "monthly-dataforseo-locations-sync",
          cronExpression: MONTHLY_DATAFORSEO_LOCATIONS_SYNC_CRON,
          triggeredBy: "monthly-cron",
          status: "success",
          summary: { queued: 1 },
        });
      } catch (error) {
        log.error({ err: error }, "cron trigger failed");
        await recordWorkerTaskEvent({
          source: "cron",
          eventType: "failed",
          taskName: "monthly-dataforseo-locations-sync",
          cronExpression: MONTHLY_DATAFORSEO_LOCATIONS_SYNC_CRON,
          triggeredBy: "monthly-cron",
          status: "failure",
          errorMessage: error instanceof Error ? error.message : String(error),
        });
      }
    },
  );

  log.info("cron schedule activated");
  return cron;
}

/**
 * Schedule a cron job to trigger page discovery for all properties daily at 2 AM UTC
 */
export async function scheduleDailyPageDiscovery() {
  const log = scheduleLogger("daily-page-discovery", DAILY_PAGE_DISCOVERY_CRON);

  try {
    // Schedule for 2 AM UTC every day
    const cron = new Cron(DAILY_PAGE_DISCOVERY_CRON, CRON_OPTIONS, async () => {
      log.info("cron trigger fired");
      await recordWorkerTaskEvent({
        source: "cron",
        eventType: "scheduled",
        taskName: "daily-page-discovery",
        cronExpression: DAILY_PAGE_DISCOVERY_CRON,
        triggeredBy: "daily-cron",
        status: "running",
      });

      try {
        // Get all active GSC properties
        const properties = await listGscPropertiesWithConnection();
        let queued = 0;
        let skipped = 0;
        let failed = 0;

        log.info({ properties: properties.length }, "fanning out");

        // Queue a discovery job for each property
        for (const property of properties) {
          if (!property.gscConnection) {
            log.debug(
              { projectGscPropertyId: property.id },
              "skipped property without a GSC connection",
            );
            skipped++;
            continue;
          }

          try {
            const jobId = `page-discovery-cron-${property.id}-${Date.now()}`;
            await queues.pageDiscovery.add(jobId, {
              projectGscPropertyId: property.id,
              discoverySources: ["gsc", "sitemap"],
              triggeredBy: "daily-cron",
            });

            log.debug(
              { projectGscPropertyId: property.id, jobId },
              "queued fan-out job",
            );
            queued++;
            await recordWorkerTaskEvent({
              source: "cron",
              eventType: "queued",
              taskName: "page-discovery",
              queueName: "page-discovery",
              jobId,
              cronExpression: DAILY_PAGE_DISCOVERY_CRON,
              triggeredBy: "daily-cron",
              projectGscPropertyId: property.id,
              status: "pending",
            });
          } catch (error) {
            log.error(
              { err: error, projectGscPropertyId: property.id },
              "failed to queue fan-out job",
            );
            // A fan-out item that fails to enqueue used to leave only this
            // console line: it appeared in neither `queued` nor `skipped`,
            // and the run still reported success. One audit row per failed
            // item is what makes it countable at all.
            failed++;
            await recordWorkerTaskEvent({
              source: "cron",
              eventType: "failed",
              taskName: "page-discovery",
              queueName: "page-discovery",
              cronExpression: DAILY_PAGE_DISCOVERY_CRON,
              triggeredBy: "daily-cron",
              projectGscPropertyId: property.id,
              status: "failure",
              errorMessage:
                error instanceof Error ? error.message : String(error),
            });
          }
        }
        await recordWorkerTaskEvent({
          source: "cron",
          eventType: "completed",
          taskName: "daily-page-discovery",
          cronExpression: DAILY_PAGE_DISCOVERY_CRON,
          triggeredBy: "daily-cron",
          // A run where some items failed to enqueue is not a success. The
          // counts add up either way, which is exactly why the old
          // unconditional "success" was invisible.
          status: failed > 0 ? "failure" : "success",
          summary: { properties: properties.length, queued, skipped, failed },
        });
      } catch (error) {
        log.error({ err: error }, "cron trigger failed");
        await recordWorkerTaskEvent({
          source: "cron",
          eventType: "failed",
          taskName: "daily-page-discovery",
          cronExpression: DAILY_PAGE_DISCOVERY_CRON,
          triggeredBy: "daily-cron",
          status: "failure",
          errorMessage: error instanceof Error ? error.message : String(error),
        });
      }
    });

    log.info("cron schedule activated");
    return cron;
  } catch (error) {
    log.error({ err: error }, "failed to register cron schedule");
    throw error;
  }
}

/**
 * Schedule a cron job to check GSC freshness for all connected properties every 3 hours.
 * Connections that need the user to reconnect (`reauthRequiredAt`) are skipped so the
 * three-hourly fan-out does not repeatedly hit Google with known-expired credentials.
 */
export async function scheduleGscFreshnessProbe() {
  const log = scheduleLogger("gsc-freshness-probe", GSC_FRESHNESS_PROBE_CRON);

  try {
    const cron = new Cron(GSC_FRESHNESS_PROBE_CRON, CRON_OPTIONS, async () => {
      log.info("cron trigger fired");
      await recordWorkerTaskEvent({
        source: "cron",
        eventType: "scheduled",
        taskName: "gsc-freshness-probe",
        cronExpression: GSC_FRESHNESS_PROBE_CRON,
        triggeredBy: "three-hour-cron",
        status: "running",
      });

      try {
        const properties = await listGscPropertiesWithConnection();
        let queued = 0;
        let skipped = 0;
        let failed = 0;

        log.info({ properties: properties.length }, "fanning out");

        for (const property of properties) {
          if (
            !property.gscConnection ||
            property.gscConnection.reauthRequiredAt
          ) {
            log.debug(
              {
                projectGscPropertyId: property.id,
                reason: !property.gscConnection
                  ? "no_connection"
                  : "reauth_required",
              },
              "skipped property for GSC freshness probe",
            );
            skipped++;
            continue;
          }

          try {
            const jobId = `gsc-freshness-probe-cron-${property.id}-${Date.now()}`;
            await queues.gscFreshnessProbe.add(
              jobId,
              {
                projectGscPropertyId: property.id,
                projectId: property.projectId,
                triggeredBy: "three-hour-cron",
              },
              {
                // Deliberate override. Retry/retention come from the queue's
                // defaultJobOptions (server/workers/queues.ts); `priority` is
                // not part of that policy — it is ordering, it is carried over
                // from the original call site unchanged, and dropping it would
                // move these jobs out of BullMQ's prioritized set.
                priority: 5,
              },
            );

            log.debug(
              { projectGscPropertyId: property.id, jobId },
              "queued fan-out job",
            );
            queued++;
            await recordWorkerTaskEvent({
              source: "cron",
              eventType: "queued",
              taskName: "gsc-freshness-probe",
              queueName: "gsc-freshness-probe",
              jobId,
              cronExpression: GSC_FRESHNESS_PROBE_CRON,
              triggeredBy: "three-hour-cron",
              projectId: property.projectId,
              projectGscPropertyId: property.id,
              status: "pending",
            });
          } catch (error) {
            log.error(
              { err: error, projectGscPropertyId: property.id },
              "failed to queue fan-out job",
            );
            // A fan-out item that fails to enqueue used to leave only this
            // console line: it appeared in neither `queued` nor `skipped`,
            // and the run still reported success. One audit row per failed
            // item is what makes it countable at all.
            failed++;
            await recordWorkerTaskEvent({
              source: "cron",
              eventType: "failed",
              taskName: "gsc-freshness-probe",
              queueName: "gsc-freshness-probe",
              cronExpression: GSC_FRESHNESS_PROBE_CRON,
              triggeredBy: "three-hour-cron",
              projectGscPropertyId: property.id,
              status: "failure",
              errorMessage:
                error instanceof Error ? error.message : String(error),
            });
          }
        }

        await recordWorkerTaskEvent({
          source: "cron",
          eventType: "completed",
          taskName: "gsc-freshness-probe",
          cronExpression: GSC_FRESHNESS_PROBE_CRON,
          triggeredBy: "three-hour-cron",
          status: failed > 0 ? "failure" : "success",
          summary: { properties: properties.length, queued, skipped, failed },
        });
      } catch (error) {
        log.error({ err: error }, "cron trigger failed");
        await recordWorkerTaskEvent({
          source: "cron",
          eventType: "failed",
          taskName: "gsc-freshness-probe",
          cronExpression: GSC_FRESHNESS_PROBE_CRON,
          triggeredBy: "three-hour-cron",
          status: "failure",
          errorMessage: error instanceof Error ? error.message : String(error),
        });
      }
    });

    log.info("cron schedule activated");
    return cron;
  } catch (error) {
    log.error({ err: error }, "failed to register cron schedule");
    throw error;
  }
}

/**
 * Schedule a cron job to trigger rendering detection for all projects weekly on Sunday at 3 AM UTC
 */
export async function scheduleWeeklyRenderingDetection() {
  const log = scheduleLogger(
    "weekly-rendering-detection",
    WEEKLY_RENDERING_DETECTION_CRON,
  );

  try {
    // Schedule for Sunday at 3 AM UTC
    const cron = new Cron(
      WEEKLY_RENDERING_DETECTION_CRON,
      CRON_OPTIONS,
      async () => {
        log.info("cron trigger fired");
        await recordWorkerTaskEvent({
          source: "cron",
          eventType: "scheduled",
          taskName: "weekly-rendering-detection",
          cronExpression: WEEKLY_RENDERING_DETECTION_CRON,
          triggeredBy: "weekly-cron",
          status: "running",
        });

        try {
          // Get all projects
          const allProjects = await listAllProjects();
          let queued = 0;
          let failed = 0;

          log.info({ projects: allProjects.length }, "fanning out");

          // Queue a detection job for each project
          for (const project of allProjects) {
            try {
              const jobId = `rendering-detect-cron-${project.id}-${Date.now()}`;
              await queues.renderingDetect.add(jobId, {
                projectId: project.id,
                triggeredBy: "weekly-cron",
              });

              log.debug({ projectId: project.id, jobId }, "queued fan-out job");
              queued++;
              await recordWorkerTaskEvent({
                source: "cron",
                eventType: "queued",
                taskName: "rendering-detect",
                queueName: "rendering-detect",
                jobId,
                cronExpression: WEEKLY_RENDERING_DETECTION_CRON,
                triggeredBy: "weekly-cron",
                projectId: project.id,
                status: "pending",
              });
            } catch (error) {
              log.error(
                { err: error, projectId: project.id },
                "failed to queue fan-out job",
              );
              // A fan-out item that fails to enqueue used to leave only this
              // console line: it appeared in neither `queued` nor `skipped`,
              // and the run still reported success. One audit row per failed
              // item is what makes it countable at all.
              failed++;
              await recordWorkerTaskEvent({
                source: "cron",
                eventType: "failed",
                taskName: "rendering-detect",
                queueName: "rendering-detect",
                cronExpression: WEEKLY_RENDERING_DETECTION_CRON,
                triggeredBy: "weekly-cron",
                projectId: project.id,
                status: "failure",
                errorMessage:
                  error instanceof Error ? error.message : String(error),
              });
            }
          }
          await recordWorkerTaskEvent({
            source: "cron",
            eventType: "completed",
            taskName: "weekly-rendering-detection",
            cronExpression: WEEKLY_RENDERING_DETECTION_CRON,
            triggeredBy: "weekly-cron",
            status: failed > 0 ? "failure" : "success",
            summary: { projects: allProjects.length, queued, failed },
          });
        } catch (error) {
          log.error({ err: error }, "cron trigger failed");
          await recordWorkerTaskEvent({
            source: "cron",
            eventType: "failed",
            taskName: "weekly-rendering-detection",
            cronExpression: WEEKLY_RENDERING_DETECTION_CRON,
            triggeredBy: "weekly-cron",
            status: "failure",
            errorMessage:
              error instanceof Error ? error.message : String(error),
          });
        }
      },
    );

    log.info("cron schedule activated");
    return cron;
  } catch (error) {
    log.error({ err: error }, "failed to register cron schedule");
    throw error;
  }
}

/**
 * Schedule a cron job to trigger CWV scheduled runs for all projects monthly on 1st at 3 AM UTC
 */
export async function scheduleMonthlyCloudCwv() {
  const log = scheduleLogger("monthly-cloud-cwv", MONTHLY_CWV_CRON);

  try {
    // Schedule for 1st of month at 3 AM UTC
    const cron = new Cron(MONTHLY_CWV_CRON, CRON_OPTIONS, async () => {
      log.info("cron trigger fired");
      await recordWorkerTaskEvent({
        source: "cron",
        eventType: "scheduled",
        taskName: "monthly-cloud-cwv",
        cronExpression: MONTHLY_CWV_CRON,
        triggeredBy: "monthly-cron",
        status: "running",
      });

      try {
        // Get all projects
        const allProjects = await listAllProjects();
        let queued = 0;
        let skipped = 0;
        let failed = 0;

        log.info({ projects: allProjects.length }, "fanning out");

        // Queue a scheduled CWV job for each project with CWV enabled
        for (const project of allProjects) {
          if (!project.cwvEnabled) {
            log.debug(
              { projectId: project.id },
              "skipped project with CWV disabled",
            );
            skipped++;
            continue;
          }

          try {
            const jobId = `cwv-scheduled-cron-${project.id}-${Date.now()}`;
            await queues.cwvScheduled.add(jobId, {
              projectId: project.id,
              triggeredBy: "monthly-cron",
            });

            log.debug({ projectId: project.id, jobId }, "queued fan-out job");
            queued++;
            await recordWorkerTaskEvent({
              source: "cron",
              eventType: "queued",
              taskName: "cwv-scheduled",
              queueName: "cwv-scheduled",
              jobId,
              cronExpression: MONTHLY_CWV_CRON,
              triggeredBy: "monthly-cron",
              projectId: project.id,
              status: "pending",
            });
          } catch (error) {
            log.error(
              { err: error, projectId: project.id },
              "failed to queue fan-out job",
            );
            // A fan-out item that fails to enqueue used to leave only this
            // console line: it appeared in neither `queued` nor `skipped`,
            // and the run still reported success. One audit row per failed
            // item is what makes it countable at all.
            failed++;
            await recordWorkerTaskEvent({
              source: "cron",
              eventType: "failed",
              taskName: "cwv-scheduled",
              queueName: "cwv-scheduled",
              cronExpression: MONTHLY_CWV_CRON,
              triggeredBy: "monthly-cron",
              projectId: project.id,
              status: "failure",
              errorMessage:
                error instanceof Error ? error.message : String(error),
            });
          }
        }
        await recordWorkerTaskEvent({
          source: "cron",
          eventType: "completed",
          taskName: "monthly-cloud-cwv",
          cronExpression: MONTHLY_CWV_CRON,
          triggeredBy: "monthly-cron",
          status: failed > 0 ? "failure" : "success",
          summary: { projects: allProjects.length, queued, skipped, failed },
        });
      } catch (error) {
        log.error({ err: error }, "cron trigger failed");
        await recordWorkerTaskEvent({
          source: "cron",
          eventType: "failed",
          taskName: "monthly-cloud-cwv",
          cronExpression: MONTHLY_CWV_CRON,
          triggeredBy: "monthly-cron",
          status: "failure",
          errorMessage: error instanceof Error ? error.message : String(error),
        });
      }
    });

    log.info("cron schedule activated");
    return cron;
  } catch (error) {
    log.error({ err: error }, "failed to register cron schedule");
    throw error;
  }
}

/**
 * Schedule a cron job to trigger T2 derivation for all projects monthly on 1st at end of month (11:59 PM UTC)
 */
export async function scheduleMonthlyT2Derivation() {
  const log = scheduleLogger(
    "monthly-t2-derivation",
    MONTHLY_T2_DERIVATION_CRON,
  );

  try {
    // Schedule for 1st of month at 00:00 UTC (which is the end of the prior month)
    const cron = new Cron(
      MONTHLY_T2_DERIVATION_CRON,
      CRON_OPTIONS,
      async () => {
        log.info("cron trigger fired");
        await recordWorkerTaskEvent({
          source: "cron",
          eventType: "scheduled",
          taskName: "monthly-t2-derivation",
          cronExpression: MONTHLY_T2_DERIVATION_CRON,
          triggeredBy: "monthly-cron",
          status: "running",
        });

        try {
          // Get all projects
          const allProjects = await listAllProjects();
          let queued = 0;
          let failed = 0;

          log.info({ projects: allProjects.length }, "fanning out");

          // Queue a T2 derivation job for each project
          for (const project of allProjects) {
            try {
              const jobId = `t2-derive-cron-${project.id}-${Date.now()}`;
              await queues.t2Derive.add(jobId, {
                projectId: project.id,
                triggeredBy: "monthly-cron",
              });

              log.debug({ projectId: project.id, jobId }, "queued fan-out job");
              queued++;
              await recordWorkerTaskEvent({
                source: "cron",
                eventType: "queued",
                taskName: "t2-derive",
                queueName: "t2-derive",
                jobId,
                cronExpression: MONTHLY_T2_DERIVATION_CRON,
                triggeredBy: "monthly-cron",
                projectId: project.id,
                status: "pending",
              });
            } catch (error) {
              log.error(
                { err: error, projectId: project.id },
                "failed to queue fan-out job",
              );
              failed++;
              await recordWorkerTaskEvent({
                source: "cron",
                eventType: "failed",
                taskName: "t2-derive",
                queueName: "t2-derive",
                cronExpression: MONTHLY_T2_DERIVATION_CRON,
                triggeredBy: "monthly-cron",
                projectId: project.id,
                status: "failure",
                errorMessage:
                  error instanceof Error ? error.message : String(error),
              });
            }
          }
          await recordWorkerTaskEvent({
            source: "cron",
            eventType: "completed",
            taskName: "monthly-t2-derivation",
            cronExpression: MONTHLY_T2_DERIVATION_CRON,
            triggeredBy: "monthly-cron",
            status: failed > 0 ? "failure" : "success",
            summary: { projects: allProjects.length, queued, failed },
          });
        } catch (error) {
          log.error({ err: error }, "cron trigger failed");
          await recordWorkerTaskEvent({
            source: "cron",
            eventType: "failed",
            taskName: "monthly-t2-derivation",
            cronExpression: MONTHLY_T2_DERIVATION_CRON,
            triggeredBy: "monthly-cron",
            status: "failure",
            errorMessage:
              error instanceof Error ? error.message : String(error),
          });
        }
      },
    );

    log.info("cron schedule activated");
    return cron;
  } catch (error) {
    log.error({ err: error }, "failed to register cron schedule");
    throw error;
  }
}

/**
 * Stop a cron job
 */
export function stopCronJob(cron: CronSchedule) {
  try {
    cron.stop();
    cronLog.debug("cron job stopped");
  } catch (error) {
    cronLog.error({ err: error }, "failed to stop cron job");
  }
}

/**
 * Nightly Search Console site health: one job per property whose connection
 * still works. A connection that needs the user to reconnect is skipped, as
 * every call would only fail again.
 */
export async function scheduleGscSiteHealth() {
  const log = scheduleLogger("gsc-site-health", GSC_SITE_HEALTH_CRON);

  const cron = new Cron(GSC_SITE_HEALTH_CRON, CRON_OPTIONS, async () => {
    log.info("cron trigger fired");
    await recordWorkerTaskEvent({
      source: "cron",
      eventType: "scheduled",
      taskName: "gsc-site-health",
      cronExpression: GSC_SITE_HEALTH_CRON,
      triggeredBy: "daily-cron",
      status: "running",
    });

    try {
      const properties = await listGscPropertiesWithConnection();
      let queued = 0;
      let skipped = 0;
      let failed = 0;

      for (const property of properties) {
        if (
          !property.gscConnection ||
          property.gscConnection.reauthRequiredAt
        ) {
          skipped++;
          continue;
        }

        try {
          // One job per property and day: a second one would only inspect
          // the same pages again (see gscSiteHealthJobId).
          const jobId = gscSiteHealthJobId(property.id);
          await queues.gscSiteHealth.add(
            jobId,
            {
              projectGscPropertyId: property.id,
              projectId: property.projectId,
              triggeredBy: "daily-cron",
            },
            { jobId },
          );
          queued++;
          await recordWorkerTaskEvent({
            source: "cron",
            eventType: "queued",
            taskName: "gsc-site-health",
            queueName: "gsc-site-health",
            jobId,
            cronExpression: GSC_SITE_HEALTH_CRON,
            triggeredBy: "daily-cron",
            projectId: property.projectId,
            projectGscPropertyId: property.id,
            status: "pending",
          });
        } catch (error) {
          log.error(
            { err: error, projectGscPropertyId: property.id },
            "failed to queue fan-out job",
          );
          failed++;
          await recordWorkerTaskEvent({
            source: "cron",
            eventType: "failed",
            taskName: "gsc-site-health",
            queueName: "gsc-site-health",
            cronExpression: GSC_SITE_HEALTH_CRON,
            triggeredBy: "daily-cron",
            projectGscPropertyId: property.id,
            status: "failure",
            errorMessage:
              error instanceof Error ? error.message : String(error),
          });
        }
      }

      await recordWorkerTaskEvent({
        source: "cron",
        eventType: "completed",
        taskName: "gsc-site-health",
        cronExpression: GSC_SITE_HEALTH_CRON,
        triggeredBy: "daily-cron",
        status: failed > 0 ? "failure" : "success",
        summary: { properties: properties.length, queued, skipped, failed },
      });
    } catch (error) {
      log.error({ err: error }, "cron trigger failed");
      await recordWorkerTaskEvent({
        source: "cron",
        eventType: "failed",
        taskName: "gsc-site-health",
        cronExpression: GSC_SITE_HEALTH_CRON,
        triggeredBy: "daily-cron",
        status: "failure",
        errorMessage: error instanceof Error ? error.message : String(error),
      });
    }
  });

  log.info("schedule registered");
  return cron;
}

/**
 * Nightly analytics sync: one job per connected source, refetching
 * the last five days. A connection that needs the user to reconnect, or that
 * is disconnected, is skipped: every call would only fail again.
 */
export async function scheduleGaIncremental() {
  const log = scheduleLogger("ga-incremental", GA_INCREMENTAL_CRON);

  const cron = new Cron(GA_INCREMENTAL_CRON, CRON_OPTIONS, async () => {
    log.info("cron trigger fired");
    await recordWorkerTaskEvent({
      source: "cron",
      eventType: "scheduled",
      taskName: "ga-incremental",
      cronExpression: GA_INCREMENTAL_CRON,
      triggeredBy: "daily-cron",
      status: "running",
    });

    try {
      const properties = await listGaPropertiesForSync();
      let queued = 0;
      let skipped = 0;
      let failed = 0;

      for (const property of properties) {
        if (gateOfSource(property) !== "ok") {
          skipped++;
          continue;
        }

        // The nightly run waits for the backfill. A backfill that failed or
        // got lost would keep it waiting for ever, so queue it again.
        if (property.backfillStatus !== "completed") {
          if (shouldRequeueBackfill(property)) {
            try {
              await requeueGaBackfill(property);
              queued++;
            } catch (error) {
              log.error(
                { err: error, analyticsSourceId: property.id },
                "failed to queue the analytics backfill again",
              );
              failed++;
            }
          } else {
            skipped++;
          }
          continue;
        }

        try {
          // One job per property and day: a second would fetch the same days.
          const jobId = `ga-incremental-${property.id}-${new Date().toISOString().slice(0, 10)}`;
          await queues.gaIncremental.add(
            jobId,
            {
              analyticsSourceId: property.id,
              projectId: property.projectId,
              triggeredBy: "daily-cron",
            },
            { jobId },
          );
          queued++;
        } catch (error) {
          log.error(
            { err: error, analyticsSourceId: property.id },
            "failed to queue fan-out job",
          );
          failed++;
        }
      }

      await recordWorkerTaskEvent({
        source: "cron",
        eventType: "completed",
        taskName: "ga-incremental",
        cronExpression: GA_INCREMENTAL_CRON,
        triggeredBy: "daily-cron",
        status: failed > 0 ? "failure" : "success",
        summary: { properties: properties.length, queued, skipped, failed },
      });
    } catch (error) {
      log.error({ err: error }, "cron trigger failed");
      await recordWorkerTaskEvent({
        source: "cron",
        eventType: "failed",
        taskName: "ga-incremental",
        cronExpression: GA_INCREMENTAL_CRON,
        triggeredBy: "daily-cron",
        status: "failure",
        errorMessage: error instanceof Error ? error.message : String(error),
      });
    }
  });

  log.info("schedule registered");
  return cron;
}

/**
 * Nightly Bing Webmaster sync: one job per connected site. A site whose
 * connection needs the user to reconnect is skipped, as every call would only
 * fail again. Consents that never got a site are pruned first.
 */
export async function scheduleBingSync() {
  const log = scheduleLogger("bing-sync", BING_SYNC_CRON);

  const cron = new Cron(BING_SYNC_CRON, CRON_OPTIONS, async () => {
    log.info("cron trigger fired");
    await recordWorkerTaskEvent({
      source: "cron",
      eventType: "scheduled",
      taskName: "bing-sync",
      cronExpression: BING_SYNC_CRON,
      triggeredBy: "daily-cron",
      status: "running",
    });

    try {
      try {
        await pruneAllAbandonedBingConnections();
      } catch (error) {
        log.error({ err: error }, "could not prune abandoned Bing connections");
      }

      const { sites, skipped } = await listBingSitesForSync();
      let queued = 0;
      let failed = 0;

      for (const site of sites) {
        try {
          await enqueueBingSync({
            projectId: site.projectId,
            siteId: site.id,
            trigger: "scheduled",
          });
          queued++;
        } catch (error) {
          log.error(
            { err: error, siteId: site.id },
            "failed to queue fan-out job",
          );
          failed++;
        }
      }

      await recordWorkerTaskEvent({
        source: "cron",
        eventType: "completed",
        taskName: "bing-sync",
        cronExpression: BING_SYNC_CRON,
        triggeredBy: "daily-cron",
        status: failed > 0 ? "failure" : "success",
        summary: { sites: sites.length + skipped, queued, skipped, failed },
      });
    } catch (error) {
      log.error({ err: error }, "cron trigger failed");
      await recordWorkerTaskEvent({
        source: "cron",
        eventType: "failed",
        taskName: "bing-sync",
        cronExpression: BING_SYNC_CRON,
        triggeredBy: "daily-cron",
        status: "failure",
        errorMessage: error instanceof Error ? error.message : String(error),
      });
    }
  });

  log.info("schedule registered");
  return cron;
}

/** Queues account deletions that stopped without finishing (RANKH-109). */
export async function scheduleAccountDeletionSweep() {
  const log = scheduleLogger(
    "account-deletion-sweep",
    ACCOUNT_DELETION_SWEEP_CRON,
  );

  const cron = new Cron(ACCOUNT_DELETION_SWEEP_CRON, CRON_OPTIONS, async () => {
    try {
      const queued = await enqueueStaleAccountDeletions();
      if (queued === 0) return;
      await recordWorkerTaskEvent({
        source: "cron",
        eventType: "completed",
        taskName: "account-deletion-sweep",
        cronExpression: ACCOUNT_DELETION_SWEEP_CRON,
        triggeredBy: "fifteen-minute-cron",
        status: "success",
        summary: { queued },
      });
    } catch (error) {
      log.error({ err: error }, "cron trigger failed");
    }
  });

  log.info("cron schedule activated");
  return cron;
}
