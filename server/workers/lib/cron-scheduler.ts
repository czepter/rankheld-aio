import type { Cron as CronSchedule } from "croner";
import { Cron } from "croner";
import {
  listAllProjects,
  listGscPropertiesWithConnection,
} from "#server/services/scheduling/fanout";
import { queues } from "../queues";
import { recordWorkerTaskEvent } from "#server/services/observability/worker-task-audit";

const DAILY_PAGE_DISCOVERY_CRON = "0 2 * * *";
const GSC_FRESHNESS_PROBE_CRON = "0 */3 * * *";
const WEEKLY_RENDERING_DETECTION_CRON = "0 3 * * 0";
const MONTHLY_CWV_CRON = "0 3 1 * *";
const MONTHLY_T2_DERIVATION_CRON = "0 0 1 * *";
const DAILY_SERP_TRACKING_CRON = "0 4 * * *";
const DAILY_SEARCH_VOLUME_CRON = "0 6 * * *";
const MONTHLY_DATAFORSEO_LOCATIONS_SYNC_CRON = "0 5 1 * *";
const SERP_RECONCILE_CRON = "*/30 * * * *";

/**
 * Schedule a daily SERP tracking pass. Enqueues one job that fans out to all
 * active technical keyword units (deduplicated) at 4 AM UTC.
 */
export async function scheduleDailySerpTracking() {
  console.log(
    "[Cron] Setting up daily SERP tracking schedule (4 AM UTC daily)",
  );

  const cron = new Cron(DAILY_SERP_TRACKING_CRON, async () => {
    console.log("[Cron] Daily SERP tracking trigger fired");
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
      await queues.serpEnqueue.add(
        jobId,
        { triggeredBy: "daily-cron" },
        {
          attempts: 2,
          backoff: { type: "exponential", delay: 5000 },
          removeOnComplete: true,
        },
      );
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
      console.error("[Cron] Error in daily SERP tracking trigger:", error);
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

  console.log("[Cron] Daily SERP tracking schedule activated");
  return cron;
}

/**
 * Fallback import sweep for tasks DataForSEO completed but never
 * successfully postbacked. Every 30 minutes.
 */
export async function scheduleSerpReconcile() {
  console.log("[Cron] Setting up SERP reconcile schedule (every 30 minutes)");

  const cron = new Cron(SERP_RECONCILE_CRON, async () => {
    console.log("[Cron] SERP reconcile trigger fired");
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
      await queues.serpReconcile.add(
        jobId,
        { triggeredBy: "thirty-minute-cron" },
        {
          attempts: 2,
          backoff: { type: "exponential", delay: 5000 },
          removeOnComplete: true,
        },
      );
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
      console.error("[Cron] Error in SERP reconcile trigger:", error);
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

  console.log("[Cron] SERP reconcile schedule activated");
  return cron;
}

/**
 * Schedule a daily search-volume pass (6 AM UTC). Enqueues one job that fans out
 * to all active keyword triples missing current-month volume (the processor's
 * month-guard bounds cost).
 */
export async function scheduleDailySearchVolume() {
  console.log(
    "[Cron] Setting up daily search volume schedule (6 AM UTC daily)",
  );

  const cron = new Cron(DAILY_SEARCH_VOLUME_CRON, async () => {
    console.log("[Cron] Daily search volume trigger fired");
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
      await queues.serpVolume.add(
        jobId,
        { triggeredBy: "daily-cron" },
        {
          attempts: 2,
          backoff: { type: "exponential", delay: 5000 },
          removeOnComplete: true,
        },
      );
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
      console.error("[Cron] Error in daily search volume trigger:", error);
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

  console.log("[Cron] Daily search volume schedule activated");
  return cron;
}

/**
 * Monthly refresh of the cached DataForSEO location/language reference lists
 * (1st of month, 5 AM UTC). These barely change; monthly is a self-healing
 * safety net alongside the admin-manual trigger.
 */
export async function scheduleMonthlyDataForSeoLocationsSync() {
  console.log(
    "[Cron] Setting up monthly DataForSEO locations/languages sync (1st of month 5 AM UTC)",
  );

  const cron = new Cron(MONTHLY_DATAFORSEO_LOCATIONS_SYNC_CRON, async () => {
    console.log("[Cron] Monthly DataForSEO locations/languages sync fired");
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
      await queues.dataforseoLocationsSync.add(
        jobId,
        { triggeredBy: "monthly-cron" },
        {
          attempts: 2,
          backoff: { type: "exponential", delay: 5000 },
          removeOnComplete: true,
        },
      );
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
      console.error(
        "[Cron] Error in monthly DataForSEO locations/languages sync trigger:",
        error,
      );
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
  });

  console.log("[Cron] Monthly DataForSEO locations/languages sync activated");
  return cron;
}

/**
 * Schedule a cron job to trigger page discovery for all properties daily at 2 AM UTC
 */
export async function scheduleDailyPageDiscovery() {
  try {
    console.log(
      "[Cron] Setting up daily page discovery schedule (2 AM UTC daily)",
    );

    // Schedule for 2 AM UTC every day
    const cron = new Cron(DAILY_PAGE_DISCOVERY_CRON, async () => {
      console.log("[Cron] Daily page discovery trigger fired");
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

        console.log(
          `[Cron] Triggering page discovery for ${properties.length} properties`,
        );

        // Queue a discovery job for each property
        for (const property of properties) {
          if (!property.gscConnection) {
            console.log(
              `[Cron] Skipping property ${property.id} - no GSC connection`,
            );
            skipped++;
            continue;
          }

          try {
            const jobId = `page-discovery-cron-${property.id}-${Date.now()}`;
            await queues.pageDiscovery.add(
              jobId,
              {
                projectGscPropertyId: property.id,
                discoverySources: ["gsc", "sitemap"],
                triggeredBy: "daily-cron",
              },
              {
                attempts: 2,
                backoff: { type: "exponential", delay: 5000 },
                removeOnComplete: true,
              },
            );

            console.log(
              `[Cron] Queued page discovery for property ${property.id}`,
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
            console.error(
              `[Cron] Failed to queue discovery for property ${property.id}:`,
              error,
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
        console.error("[Cron] Error in daily page discovery trigger:", error);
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

    console.log("[Cron] Daily page discovery schedule activated");
    return cron;
  } catch (error) {
    console.error("[Cron] Failed to schedule daily page discovery:", error);
    throw error;
  }
}

/**
 * Schedule a cron job to check GSC freshness for all connected properties every 3 hours
 */
export async function scheduleGscFreshnessProbe() {
  try {
    console.log(
      "[Cron] Setting up GSC freshness probe schedule (every 3 hours)",
    );

    const cron = new Cron(GSC_FRESHNESS_PROBE_CRON, async () => {
      console.log("[Cron] GSC freshness probe trigger fired");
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

        console.log(
          `[Cron] Triggering GSC freshness probes for ${properties.length} properties`,
        );

        for (const property of properties) {
          if (!property.gscConnection) {
            console.log(
              `[Cron] Skipping property ${property.id} - no GSC connection`,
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
                attempts: 3,
                backoff: { type: "exponential", delay: 2000 },
                priority: 5,
                removeOnComplete: true,
              },
            );

            console.log(
              `[Cron] Queued GSC freshness probe for property ${property.id}`,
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
            console.error(
              `[Cron] Failed to queue incremental GSC sync for property ${property.id}:`,
              error,
            );
            // A fan-out item that fails to enqueue used to leave only this
            // console line: it appeared in neither `queued` nor `skipped`,
            // and the run still reported success. One audit row per failed
            // item is what makes it countable at all.
            failed++;
            await recordWorkerTaskEvent({
              source: "cron",
              eventType: "failed",
              taskName: "gsc-incremental",
              queueName: "gsc-incremental",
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
        console.error("[Cron] Error in GSC freshness probe trigger:", error);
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

    console.log("[Cron] GSC freshness probe schedule activated");
    return cron;
  } catch (error) {
    console.error("[Cron] Failed to schedule GSC freshness probe:", error);
    throw error;
  }
}

/**
 * Schedule a cron job to trigger rendering detection for all projects weekly on Sunday at 3 AM UTC
 */
export async function scheduleWeeklyRenderingDetection() {
  try {
    console.log(
      "[Cron] Setting up weekly rendering detection schedule (Sunday 3 AM UTC)",
    );

    // Schedule for Sunday at 3 AM UTC
    const cron = new Cron(WEEKLY_RENDERING_DETECTION_CRON, async () => {
      console.log("[Cron] Weekly rendering detection trigger fired");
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

        console.log(
          `[Cron] Triggering rendering detection for ${allProjects.length} projects`,
        );

        // Queue a detection job for each project
        for (const project of allProjects) {
          try {
            const jobId = `rendering-detect-cron-${project.id}-${Date.now()}`;
            await queues.renderingDetect.add(
              jobId,
              {
                projectId: project.id,
                triggeredBy: "weekly-cron",
              },
              {
                attempts: 2,
                backoff: { type: "exponential", delay: 5000 },
                removeOnComplete: true,
              },
            );

            console.log(
              `[Cron] Queued rendering detection for project ${project.id}`,
            );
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
            console.error(
              `[Cron] Failed to queue rendering detection for project ${project.id}:`,
              error,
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
        console.error(
          "[Cron] Error in weekly rendering detection trigger:",
          error,
        );
        await recordWorkerTaskEvent({
          source: "cron",
          eventType: "failed",
          taskName: "weekly-rendering-detection",
          cronExpression: WEEKLY_RENDERING_DETECTION_CRON,
          triggeredBy: "weekly-cron",
          status: "failure",
          errorMessage: error instanceof Error ? error.message : String(error),
        });
      }
    });

    console.log("[Cron] Weekly rendering detection schedule activated");
    return cron;
  } catch (error) {
    console.error(
      "[Cron] Failed to schedule weekly rendering detection:",
      error,
    );
    throw error;
  }
}

/**
 * Schedule a cron job to trigger CWV scheduled runs for all projects monthly on 1st at 3 AM UTC
 */
export async function scheduleMonthlyCloudCwv() {
  try {
    console.log(
      "[Cron] Setting up monthly Cloud CWV schedule (1st of month 3 AM UTC)",
    );

    // Schedule for 1st of month at 3 AM UTC
    const cron = new Cron(MONTHLY_CWV_CRON, async () => {
      console.log("[Cron] Monthly Cloud CWV trigger fired");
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
        let failed = 0;

        console.log(
          `[Cron] Triggering monthly CWV runs for ${allProjects.length} projects`,
        );

        // Queue a scheduled CWV job for each project
        for (const project of allProjects) {
          try {
            const jobId = `cwv-scheduled-cron-${project.id}-${Date.now()}`;
            await queues.cwvScheduled.add(
              jobId,
              {
                projectId: project.id,
                triggeredBy: "monthly-cron",
              },
              {
                attempts: 2,
                backoff: { type: "exponential", delay: 5000 },
                removeOnComplete: true,
              },
            );

            console.log(
              `[Cron] Queued monthly CWV run for project ${project.id}`,
            );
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
            console.error(
              `[Cron] Failed to queue monthly CWV for project ${project.id}:`,
              error,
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
          summary: { projects: allProjects.length, queued, failed },
        });
      } catch (error) {
        console.error("[Cron] Error in monthly Cloud CWV trigger:", error);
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

    console.log("[Cron] Monthly Cloud CWV schedule activated");
    return cron;
  } catch (error) {
    console.error("[Cron] Failed to schedule monthly Cloud CWV:", error);
    throw error;
  }
}

/**
 * Schedule a cron job to trigger T2 derivation for all projects monthly on 1st at end of month (11:59 PM UTC)
 */
export async function scheduleMonthlyT2Derivation() {
  try {
    console.log(
      "[Cron] Setting up monthly T2 derivation schedule (1st of month 12:00 AM UTC next month = end of prior month)",
    );

    // Schedule for 1st of month at 00:00 UTC (which is the end of the prior month)
    const cron = new Cron(MONTHLY_T2_DERIVATION_CRON, async () => {
      console.log("[Cron] Monthly T2 derivation trigger fired");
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

        console.log(
          `[Cron] Triggering T2 derivation for ${allProjects.length} projects`,
        );

        // Queue a T2 derivation job for each project
        for (const project of allProjects) {
          try {
            const jobId = `t2-derive-cron-${project.id}-${Date.now()}`;
            await queues.t2Derive.add(
              jobId,
              {
                projectId: project.id,
                triggeredBy: "monthly-cron",
              },
              {
                attempts: 2,
                backoff: { type: "exponential", delay: 5000 },
                removeOnComplete: true,
              },
            );

            console.log(
              `[Cron] Queued T2 derivation for project ${project.id}`,
            );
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
            console.error(
              `[Cron] Failed to queue T2 derivation for project ${project.id}:`,
              error,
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
        console.error("[Cron] Error in monthly T2 derivation trigger:", error);
        await recordWorkerTaskEvent({
          source: "cron",
          eventType: "failed",
          taskName: "monthly-t2-derivation",
          cronExpression: MONTHLY_T2_DERIVATION_CRON,
          triggeredBy: "monthly-cron",
          status: "failure",
          errorMessage: error instanceof Error ? error.message : String(error),
        });
      }
    });

    console.log("[Cron] Monthly T2 derivation schedule activated");
    return cron;
  } catch (error) {
    console.error("[Cron] Failed to schedule monthly T2 derivation:", error);
    throw error;
  }
}

/**
 * Stop a cron job
 */
export function stopCronJob(cron: CronSchedule) {
  try {
    cron.stop();
    console.log("[Cron] Cron job stopped");
  } catch (error) {
    console.error("[Cron] Error stopping cron job:", error);
  }
}
