import { UnrecoverableError } from "bullmq";
import {
  loadGscPropertyForSync,
  markGscPropertySynced,
  persistGscLevelRows,
} from "#server/services/gsc/incremental-sync";
import {
  GscClient,
  GscClientError,
  isGscReauthorizationRequiredError,
} from "../lib/gsc-client";
import { decryptToken } from "#server/utils/gsc-oauth";
import {
  publishProjectEvent,
  createProgressEvent,
  createErrorEvent,
} from "#server/services/events/project-events";
import { Redis } from "ioredis";
import type { GscLevel } from "~/shared/types/gsc";
import { queues } from "../queues";
import { refreshProjectKeywordQueriesForProject } from "#server/services/gsc/keyword-queries-refresh";
import { updateLatestProjectSyncJobStatus } from "#server/services/gsc/sync-overview";
import { notifyGscAuthExpired } from "../lib/gsc-auth-expired-notification";

const redis = new Redis(process.env.REDIS_URL || "redis://localhost:6379");
const GSC_INCREMENTAL_KIND = "gsc-incremental";

const GSC_LEVELS: GscLevel[] = [
  "daily",
  "daily_query",
  "daily_page",
  "daily_query_page",
  "daily_country",
  "daily_query_country",
  "daily_page_country",
];

interface GscIncrementalJob {
  data: {
    projectGscPropertyId: number;
    projectId: number;
  };
  updateProgress(progress: number): Promise<void>;
  id: string;
}

async function updateIncrementalJobStatus(
  projectGscPropertyId: number,
  values: Partial<
    Parameters<typeof updateLatestProjectSyncJobStatus>[0]["values"]
  >,
) {
  await updateLatestProjectSyncJobStatus({
    projectGscPropertyId,
    kind: GSC_INCREMENTAL_KIND,
    values,
  });
}

export async function processGscIncremental(job: GscIncrementalJob) {
  const { projectGscPropertyId, projectId } = job.data;
  console.log(`[gscIncremental] Processing property ${projectGscPropertyId}`);

  const lockKey = `gsc-incremental-lock:${projectGscPropertyId}`;
  // Whether THIS invocation is the one holding the lock. The finally block
  // below releases the lock unconditionally, so without this flag the job that
  // *failed* to acquire deleted the lock the running job still held — leaving
  // the next arrival free to acquire and run concurrently. The dedup did not
  // dedup.
  let holdsLock = false;

  try {
    // Try to acquire lock with 15 minute expiration
    const lockAcquired = await redis.set(lockKey, job.id, "NX", "EX", 900);
    holdsLock = Boolean(lockAcquired);
    if (!lockAcquired) {
      console.log(
        `[gscIncremental] Another sync in progress for property ${projectGscPropertyId}`,
      );
      return { status: "skipped", reason: "lock_exists" };
    }

    await updateIncrementalJobStatus(projectGscPropertyId, {
      status: "running",
      startedAt: new Date(),
      payload: { windowDays: 5, percentComplete: 0 },
    });

    // Load property and connection
    const property = await loadGscPropertyForSync(projectGscPropertyId);

    if (!property)
      throw new Error(`Property ${projectGscPropertyId} not found`);
    if (!property.gscConnection)
      throw new Error(`No GSC connection for property ${projectGscPropertyId}`);

    const connection = property.gscConnection;
    const accessToken = await decryptToken(connection.accessTokenEncrypted);
    const refreshToken = await decryptToken(connection.refreshTokenEncrypted);
    const client = new GscClient(
      accessToken,
      refreshToken,
      redis,
      connection.googleAccountEmail,
    );

    // Last 5 days of data
    const endDate = new Date();
    const startDate = new Date();
    startDate.setDate(startDate.getDate() - 5);

    const startDateStr = startDate.toISOString().split("T")[0];
    const endDateStr = endDate.toISOString().split("T")[0];

    console.log(
      `[gscIncremental] Fetching last 5 days (${startDateStr} to ${endDateStr}) for property ${projectGscPropertyId}`,
    );

    let totalRowsWritten = 0;

    // Process each GSC level
    for (const level of GSC_LEVELS) {
      console.log(`[gscIncremental] Processing level: ${level}`);

      let levelRowsWritten = 0;
      let startRow = 0;
      const pageSize = 25000;

      while (true) {
        const rows = await client.query(
          property.propertyUrl,
          level,
          startDateStr,
          endDateStr,
          startRow,
          property.id,
        );

        if (rows.length === 0) break;

        // Upsert into appropriate hypertable
        await persistGscLevelRows(level, property.id, rows);

        levelRowsWritten += rows.length;
        startRow += rows.length;

        // Update job progress
        const percentComplete = Math.min(
          (totalRowsWritten + levelRowsWritten) / 50000,
          100,
        );
        await job.updateProgress(percentComplete);
        await updateIncrementalJobStatus(projectGscPropertyId, {
          status: "running",
          payload: { windowDays: 5, percentComplete },
        });

        // Emit progress event
        await publishProjectEvent(
          projectId,
          createProgressEvent("gsc-incremental", percentComplete, 0),
          { projectGscPropertyId },
        );

        if (rows.length < pageSize) break;
      }

      totalRowsWritten += levelRowsWritten;
      console.log(
        `[gscIncremental] Completed level ${level}: ${levelRowsWritten} rows`,
      );
    }

    console.log(
      `[gscIncremental] Completed property ${projectGscPropertyId}: ${totalRowsWritten} total rows`,
    );
    await refreshProjectKeywordQueriesForProject(projectId);
    const syncCompletedAt = new Date();
    await markGscPropertySynced(projectGscPropertyId, syncCompletedAt);
    await updateIncrementalJobStatus(projectGscPropertyId, {
      status: "completed",
      completedAt: syncCompletedAt,
      payload: {
        windowDays: 5,
        percentComplete: 100,
        totalRowsWritten,
      },
    });

    // Emit completion event with summary
    await publishProjectEvent(
      projectId,
      {
        type: "gsc-incremental-complete",
        timestamp: syncCompletedAt.toISOString(),
        metadata: {
          rows_written: totalRowsWritten,
          property_id: projectGscPropertyId,
        },
      },
      { projectGscPropertyId },
    );

    // Materialize unassigned keyword rows before T2 derivation.
    console.log(
      `[gscIncremental] Emitting unassigned-keyword-derive job for property ${projectGscPropertyId}`,
    );
    await queues.unassignedKeywordDerive.add(
      `unassigned-keyword-derive-${projectGscPropertyId}`,
      {
        projectId,
        projectGscPropertyId,
        startDate: startDateStr,
        endDate: endDateStr,
        triggeredBy: "gsc-incremental",
      },
      {
        attempts: 3,
        backoff: { type: "exponential", delay: 2000 },
        removeOnComplete: true,
      },
    );

    return { success: true };
  } catch (error) {
    const err = error as { message?: string; code?: string };

    // Handle rate limit errors specifically
    if (err instanceof GscClientError && err.code === "RATE_LIMIT") {
      console.error(
        `[gscIncremental] Rate limit exceeded for property ${projectGscPropertyId}:`,
        err.message,
      );

      // Publish rate limit error event
      const errorEvent = createErrorEvent(
        `GSC rate limit exceeded: ${err.message}. Sync paused.`,
      );
      await updateIncrementalJobStatus(projectGscPropertyId, {
        status: "failed",
        errorMessage: err.message,
      });
      await publishProjectEvent(projectId, errorEvent, {
        projectGscPropertyId,
      });

      // Re-throw with backoff signal
      throw new Error(`RATE_LIMIT: ${err.message}`);
    }

    // Handle other GSC client errors
    if (err instanceof GscClientError) {
      console.error(
        `[gscIncremental] GSC client error for property ${projectGscPropertyId}:`,
        err.code,
        err.message,
      );

      if (isGscReauthorizationRequiredError(err)) {
        const message = `${err.message} Incremental sync stopped until the connection is refreshed.`;
        const errorEvent = createErrorEvent(message);
        await updateIncrementalJobStatus(projectGscPropertyId, {
          status: "failed",
          errorMessage: message,
        });
        await publishProjectEvent(projectId, errorEvent, {
          projectGscPropertyId,
        });
        await notifyGscAuthExpired({
          projectId,
          projectGscPropertyId,
          trigger: "gsc-incremental",
        });

        throw new UnrecoverableError(message);
      }

      const errorEvent = createErrorEvent(
        `GSC error (${err.code}): ${err.message}`,
      );
      await updateIncrementalJobStatus(projectGscPropertyId, {
        status: "failed",
        errorMessage: err.message,
      });
      await publishProjectEvent(projectId, errorEvent, {
        projectGscPropertyId,
      });

      throw err;
    }

    console.error(
      `[gscIncremental] Error processing property ${projectGscPropertyId}:`,
      error,
    );

    const errorEvent = createErrorEvent(
      `Incremental sync failed: ${err?.message || "Unknown error"}`,
    );
    await updateIncrementalJobStatus(projectGscPropertyId, {
      status: "failed",
      errorMessage: err?.message || "Unknown error",
    });
    await publishProjectEvent(projectId, errorEvent, { projectGscPropertyId });

    // Retry with exponential backoff
    throw error;
  } finally {
    // Release the lock only if this invocation actually took it. Releasing
    // unconditionally meant the skip path deleted another job's live lock.
    if (holdsLock) {
      await redis.del(lockKey);
    }
  }
}
