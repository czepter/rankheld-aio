import { runT2Derive } from "#server/services/performance/t2-derive";
import { asSystem } from "#server/services/context";
import { publishProjectEvent } from "#server/services/events/project-events";
import { toJobError } from "../lib/job-failures";
import { queues } from "../queues";

interface T2DeriveJob {
  data: {
    projectId: number;
    triggeredBy?: string;
  };
}

/**
 * Main T2 derivation processor.
 * Aggregates T1 raw data into T2 snapshots.
 */
export async function processT2Derive(job: T2DeriveJob) {
  const { projectId } = job.data;

  console.log(`[t2Derive] Processing T2 derivation for project ${projectId}`);

  try {
    const result = await runT2Derive(
      asSystem("t2-derive"),
      projectId,
      new Date(),
    );

    console.log(
      `[t2Derive] Upserted project_snapshot for project ${result.projectSnapshotProjectId}`,
    );

    await publishProjectEvent(projectId, {
      type: "progress",
      timestamp: new Date().toISOString(),
      metadata: {
        task: "t2-derive-project-snapshots",
        percent_complete: 20,
        eta_seconds: 30,
      },
    });

    console.log(
      `[t2Derive] Upserted ${result.querySnapshotsCount} query_snapshots`,
    );

    await publishProjectEvent(projectId, {
      type: "progress",
      timestamp: new Date().toISOString(),
      metadata: {
        task: "t2-derive-query-snapshots",
        percent_complete: 40,
        eta_seconds: 20,
      },
    });

    console.log(
      `[t2Derive] Upserted ${result.pageSnapshotsCount} page_snapshots`,
    );

    await publishProjectEvent(projectId, {
      type: "progress",
      timestamp: new Date().toISOString(),
      metadata: {
        task: "t2-derive-page-snapshots",
        percent_complete: 60,
        eta_seconds: 15,
      },
    });

    console.log(
      `[t2Derive] Upserted ${result.queryVolatilitiesCount} query_volatilities`,
    );

    await publishProjectEvent(projectId, {
      type: "progress",
      timestamp: new Date().toISOString(),
      metadata: {
        task: "t2-derive-volatilities",
        percent_complete: 85,
        eta_seconds: 5,
      },
    });

    await publishProjectEvent(projectId, {
      type: "progress",
      timestamp: new Date().toISOString(),
      metadata: {
        task: "t2-derive-complete",
        percent_complete: 100,
        eta_seconds: 0,
      },
    });

    console.log(`[t2Derive] T2 derivation complete for project ${projectId}`);

    console.log(`[t2Derive] Emitting cache-warm job for project ${projectId}`);
    await queues.cacheWarm.add(`cache-warm-${projectId}`, {
      projectId,
      triggeredBy: "t2-derive",
    });

    return result;
  } catch (error) {
    console.error(
      `[t2Derive] Error processing T2 derivation for project ${projectId}:`,
      error,
    );

    throw toJobError(error);
  }
}
