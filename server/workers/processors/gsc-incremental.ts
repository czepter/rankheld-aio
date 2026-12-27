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
import { getRedis } from "#server/infra/redis";
import type { GscLevel } from "~~/shared/types/gsc";
import { enqueueBrandRollup } from "#server/services/gsc/brand-rollup-enqueue";
import { enqueueProjectRecommendations } from "#server/services/recommendations/enqueue";
import { queues } from "../queues";
import { jobLogger } from "../lib/job-logger";
import { refreshProjectKeywordQueriesForProject } from "#server/services/gsc/keyword-queries-refresh";
import { updateLatestProjectSyncJobStatus } from "#server/services/gsc/sync-overview";
import { notifyGscAuthExpired } from "../lib/gsc-auth-expired-notification";

const GSC_INCREMENTAL_KIND = "gsc-incremental";
export const DEFAULT_INCREMENTAL_WINDOW_DAYS = 5;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const GSC_LEVELS: GscLevel[] = [
  "daily",
  "daily_query",
  "daily_page",
  "daily_query_page",
  "daily_country",
  "daily_query_country",
  "daily_page_country",
];

export interface GscIncrementalJobData {
  projectGscPropertyId: number;
  projectId: number;
  /** Optional inclusive start date (YYYY-MM-DD) for catch-up runs. */
  startDate?: string;
  /** Optional inclusive end date (YYYY-MM-DD) for catch-up runs; defaults to today. */
  endDate?: string;
  /** Optional lookback window in days (positive integer) when startDate is not set. Defaults to 5. */
  windowDays?: number;
  triggeredBy?: string;
}

export interface GscIncrementalJob {
  data: GscIncrementalJobData;
  updateProgress(progress: number): Promise<void>;
  id: string;
}

function assertIsoDate(value: string, field: "startDate" | "endDate"): string {
  if (!ISO_DATE_RE.test(value)) {
    throw new Error(`Invalid ${field}: expected YYYY-MM-DD, got "${value}"`);
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== value
  ) {
    throw new Error(
      `Invalid ${field}: "${value}" is not a valid calendar date`,
    );
  }
  return value;
}

/**
 * Resolves the date window for an incremental or catch-up sync job.
 * Default behavior (no overrides): `[today - 5 days, today]` with `windowDays = 5`.
 * Catch-up overrides:
 * - `startDate` (with optional `endDate`, defaulting to today)
 * - `windowDays` (positive integer lookback from `endDate` or today)
 */
export function resolveIncrementalDateRange(
  data: Pick<GscIncrementalJobData, "startDate" | "endDate" | "windowDays">,
  now: Date = new Date(),
): { startDate: string; endDate: string; windowDays: number } {
  if (data.startDate !== undefined) {
    const startDate = assertIsoDate(data.startDate, "startDate");
    const endDate =
      data.endDate !== undefined
        ? assertIsoDate(data.endDate, "endDate")
        : now.toISOString().slice(0, 10);

    if (startDate > endDate) {
      throw new Error(
        `Invalid catch-up date range: startDate (${startDate}) is after endDate (${endDate})`,
      );
    }

    const startMs = Date.parse(`${startDate}T00:00:00.000Z`);
    const endMs = Date.parse(`${endDate}T00:00:00.000Z`);
    const windowDays = Math.max(
      1,
      Math.round((endMs - startMs) / (24 * 60 * 60 * 1000)),
    );

    return { startDate, endDate, windowDays };
  }

  if (data.windowDays !== undefined) {
    if (!Number.isInteger(data.windowDays) || data.windowDays < 1) {
      throw new Error(
        `Invalid windowDays: expected a positive integer, got ${String(data.windowDays)}`,
      );
    }
    const endDateStr =
      data.endDate !== undefined
        ? assertIsoDate(data.endDate, "endDate")
        : now.toISOString().slice(0, 10);
    const startDateObj = new Date(`${endDateStr}T00:00:00.000Z`);
    startDateObj.setUTCDate(startDateObj.getUTCDate() - data.windowDays);

    return {
      startDate: startDateObj.toISOString().slice(0, 10),
      endDate: endDateStr,
      windowDays: data.windowDays,
    };
  }

  if (data.endDate !== undefined) {
    const endDateStr = assertIsoDate(data.endDate, "endDate");
    const startDateObj = new Date(`${endDateStr}T00:00:00.000Z`);
    startDateObj.setUTCDate(
      startDateObj.getUTCDate() - DEFAULT_INCREMENTAL_WINDOW_DAYS,
    );
    return {
      startDate: startDateObj.toISOString().slice(0, 10),
      endDate: endDateStr,
      windowDays: DEFAULT_INCREMENTAL_WINDOW_DAYS,
    };
  }

  // Default: last 5 days of data
  const endDate = new Date(now.getTime());
  const startDate = new Date(now.getTime());
  startDate.setDate(startDate.getDate() - DEFAULT_INCREMENTAL_WINDOW_DAYS);

  return {
    startDate: startDate.toISOString().slice(0, 10),
    endDate: endDate.toISOString().slice(0, 10),
    windowDays: DEFAULT_INCREMENTAL_WINDOW_DAYS,
  };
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
  const log = jobLogger(job).child({ projectGscPropertyId, projectId });

  const lockKey = `gsc-incremental-lock:${projectGscPropertyId}`;
  // Whether THIS invocation is the one holding the lock. The finally block
  // below releases the lock unconditionally, so without this flag the job that
  // *failed* to acquire deleted the lock the running job still held — leaving
  // the next arrival free to acquire and run concurrently. The dedup did not
  // dedup.
  let holdsLock = false;

  try {
    // Try to acquire lock with 15 minute expiration
    const lockAcquired = await getRedis().set(lockKey, job.id, "EX", 900, "NX");
    holdsLock = Boolean(lockAcquired);
    if (!lockAcquired) {
      log.info("another sync holds the lock; skipping");
      return { status: "skipped", reason: "lock_exists" };
    }

    const {
      startDate: startDateStr,
      endDate: endDateStr,
      windowDays,
    } = resolveIncrementalDateRange(job.data);

    await updateIncrementalJobStatus(projectGscPropertyId, {
      status: "running",
      startedAt: new Date(),
      payload: {
        windowDays,
        startDate: startDateStr,
        endDate: endDateStr,
        percentComplete: 0,
      },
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
      getRedis(),
      connection.googleAccountEmail,
    );

    log.debug(
      { startDate: startDateStr, endDate: endDateStr, windowDays },
      "fetching window",
    );

    let totalRowsWritten = 0;

    // Process each GSC level
    for (const level of GSC_LEVELS) {
      log.debug({ level }, "processing GSC level");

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
          payload: {
            windowDays,
            startDate: startDateStr,
            endDate: endDateStr,
            percentComplete,
          },
        });

        // Live stream only: the sync log records outcomes, not steps.
        await publishProjectEvent(
          projectId,
          createProgressEvent("gsc-incremental", percentComplete, 0),
          { projectGscPropertyId, persist: false },
        );

        if (rows.length < pageSize) break;
      }

      totalRowsWritten += levelRowsWritten;
      log.debug(
        { level, rowsWritten: levelRowsWritten },
        "completed GSC level",
      );
    }

    log.info(
      {
        rowsWritten: totalRowsWritten,
        startDate: startDateStr,
        endDate: endDateStr,
      },
      "incremental sync completed",
    );
    await refreshProjectKeywordQueriesForProject(projectId, {
      startDate: startDateStr,
      endDate: endDateStr,
      propertyIds: [projectGscPropertyId],
    });
    const syncCompletedAt = new Date();
    await markGscPropertySynced(projectGscPropertyId, syncCompletedAt);
    await updateIncrementalJobStatus(projectGscPropertyId, {
      status: "completed",
      completedAt: syncCompletedAt,
      payload: {
        windowDays,
        startDate: startDateStr,
        endDate: endDateStr,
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
    log.debug("emitting unassigned-keyword-derive job");
    await queues.unassignedKeywordDerive.add(
      `unassigned-keyword-derive-${projectGscPropertyId}`,
      {
        projectId,
        projectGscPropertyId,
        startDate: startDateStr,
        endDate: endDateStr,
        triggeredBy: "gsc-incremental",
      },
    );

    // The brand / non-brand chart rollup for the days this sync touched.
    await enqueueBrandRollup({
      projectId,
      projectGscPropertyId,
      startDate: startDateStr,
      endDate: endDateStr,
      triggeredBy: "gsc-incremental",
    });

    // Fresh Search Console days change the candidates of "Maßnahmen".
    await enqueueProjectRecommendations(projectId, "gsc-incremental");

    return { success: true };
  } catch (error) {
    const err = error as { message?: string; code?: string };

    // Handle rate limit errors specifically
    if (err instanceof GscClientError && err.code === "RATE_LIMIT") {
      log.error({ err, code: err.code }, "GSC rate limit exceeded");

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
      throw new Error(`RATE_LIMIT: ${err.message}`, { cause: error });
    }

    // Handle other GSC client errors
    if (err instanceof GscClientError) {
      log.error({ err, code: err.code }, "GSC client error");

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

    log.error({ err: error }, "incremental sync failed");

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
      await getRedis().del(lockKey);
    }
  }
}
