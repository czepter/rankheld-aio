import { runT2Derive } from "#server/services/performance/t2-derive";
import { asSystem } from "#server/services/context";
import { publishProjectEvent } from "#server/services/events/project-events";
import { toJobError } from "../lib/job-failures";
import { queues } from "../queues";
import { jobLogger } from "../lib/job-logger";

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

  const log = jobLogger(job).child({ projectId });

  try {
    const result = await runT2Derive(
      asSystem("t2-derive"),
      projectId,
      new Date(),
    );

    log.debug(
      { projectSnapshotProjectId: result.projectSnapshotProjectId },
      "upserted project_snapshot",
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

    log.debug({ rows: result.querySnapshotsCount }, "upserted query_snapshots");

    await publishProjectEvent(projectId, {
      type: "progress",
      timestamp: new Date().toISOString(),
      metadata: {
        task: "t2-derive-query-snapshots",
        percent_complete: 40,
        eta_seconds: 20,
      },
    });

    log.debug({ rows: result.pageSnapshotsCount }, "upserted page_snapshots");

    await publishProjectEvent(projectId, {
      type: "progress",
      timestamp: new Date().toISOString(),
      metadata: {
        task: "t2-derive-page-snapshots",
        percent_complete: 60,
        eta_seconds: 15,
      },
    });

    log.debug(
      { rows: result.queryVolatilitiesCount },
      "upserted query_volatilities",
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

    log.info(
      {
        querySnapshots: result.querySnapshotsCount,
        pageSnapshots: result.pageSnapshotsCount,
        queryVolatilities: result.queryVolatilitiesCount,
      },
      "T2 derivation completed",
    );
    await queues.cacheWarm.add(`cache-warm-${projectId}`, {
      projectId,
      triggeredBy: "t2-derive",
    });

    return result;
  } catch (error) {
    log.error({ err: error }, "T2 derivation failed");

    throw toJobError(error);
  }
}
