import type { Cron as CronSchedule } from "croner";
import { Cron } from "croner";
import { db } from "#server/db";
import { queues } from "../queues";

/**
 * Schedule a cron job to trigger page discovery for all properties daily at 2 AM UTC
 */
export async function scheduleDailyPageDiscovery() {
  try {
    console.log(
      "[Cron] Setting up daily page discovery schedule (2 AM UTC daily)",
    );

    // Schedule for 2 AM UTC every day
    const cron = new Cron("0 2 * * *", async () => {
      console.log("[Cron] Daily page discovery trigger fired");

      try {
        // Get all active GSC properties
        const properties = await db.query.projectGscProperties.findMany({
          with: { gscConnection: true },
        });

        console.log(
          `[Cron] Triggering page discovery for ${properties.length} properties`,
        );

        // Queue a discovery job for each property
        for (const property of properties) {
          if (!property.gscConnection) {
            console.log(
              `[Cron] Skipping property ${property.id} - no GSC connection`,
            );
            continue;
          }

          try {
            await queues.pageDiscovery.add(
              `page-discovery-cron-${property.id}-${Date.now()}`,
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
          } catch (error) {
            console.error(
              `[Cron] Failed to queue discovery for property ${property.id}:`,
              error,
            );
          }
        }
      } catch (error) {
        console.error("[Cron] Error in daily page discovery trigger:", error);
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
 * Schedule a cron job to trigger rendering detection for all projects weekly on Sunday at 3 AM UTC
 */
export async function scheduleWeeklyRenderingDetection() {
  try {
    console.log(
      "[Cron] Setting up weekly rendering detection schedule (Sunday 3 AM UTC)",
    );

    // Schedule for Sunday at 3 AM UTC
    const cron = new Cron("0 3 * * 0", async () => {
      console.log("[Cron] Weekly rendering detection trigger fired");

      try {
        // Get all projects
        const allProjects = await db.query.projects.findMany();

        console.log(
          `[Cron] Triggering rendering detection for ${allProjects.length} projects`,
        );

        // Queue a detection job for each project
        for (const project of allProjects) {
          try {
            await queues.renderingDetect.add(
              `rendering-detect-cron-${project.id}-${Date.now()}`,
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
          } catch (error) {
            console.error(
              `[Cron] Failed to queue rendering detection for project ${project.id}:`,
              error,
            );
          }
        }
      } catch (error) {
        console.error(
          "[Cron] Error in weekly rendering detection trigger:",
          error,
        );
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
    const cron = new Cron("0 3 1 * *", async () => {
      console.log("[Cron] Monthly Cloud CWV trigger fired");

      try {
        // Get all projects
        const allProjects = await db.query.projects.findMany();

        console.log(
          `[Cron] Triggering monthly CWV runs for ${allProjects.length} projects`,
        );

        // Queue a scheduled CWV job for each project
        for (const project of allProjects) {
          try {
            await queues.cwvScheduled.add(
              `cwv-scheduled-cron-${project.id}-${Date.now()}`,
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
          } catch (error) {
            console.error(
              `[Cron] Failed to queue monthly CWV for project ${project.id}:`,
              error,
            );
          }
        }
      } catch (error) {
        console.error("[Cron] Error in monthly Cloud CWV trigger:", error);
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
    const cron = new Cron("0 0 1 * *", async () => {
      console.log("[Cron] Monthly T2 derivation trigger fired");

      try {
        // Get all projects
        const allProjects = await db.query.projects.findMany();

        console.log(
          `[Cron] Triggering T2 derivation for ${allProjects.length} projects`,
        );

        // Queue a T2 derivation job for each project
        for (const project of allProjects) {
          try {
            await queues.t2Derive.add(
              `t2-derive-cron-${project.id}-${Date.now()}`,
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
          } catch (error) {
            console.error(
              `[Cron] Failed to queue T2 derivation for project ${project.id}:`,
              error,
            );
          }
        }
      } catch (error) {
        console.error("[Cron] Error in monthly T2 derivation trigger:", error);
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
