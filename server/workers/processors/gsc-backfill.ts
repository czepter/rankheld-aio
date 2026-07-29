import { UnrecoverableError } from "bullmq";
import {
  loadCompletedUnassignedBackfillLevels as loadCompletedUnassignedBackfillLevelsForKinds,
  updateBackfillJobStatus as updateBackfillJobStatusService,
} from "#server/services/gsc/backfill-sync";
import {
  loadGscPropertyForSync,
  markGscPropertySynced,
  persistGscLevelRows,
} from "#server/services/gsc/incremental-sync";
import { parametersPerRowForLevel } from "#server/services/gsc/level-upsert";
import {
  GscClient,
  GscClientError,
  isGscReauthorizationRequiredError,
} from "../lib/gsc-client";
import { notifyGscAuthExpired } from "../lib/gsc-auth-expired-notification";
import { decryptToken } from "#server/utils/gsc-oauth";
import {
  publishProjectEvent,
  createProgressEvent,
  createGscBackfillCompleteEvent,
  createErrorEvent,
} from "#server/services/events/project-events";
import { Redis } from "ioredis";
import type { GscLevel } from "~/shared/types/gsc";
import { queues } from "../queues";
import { refreshProjectKeywordQueriesForProject } from "#server/services/gsc/keyword-queries-refresh";

const redis = new Redis(process.env.REDIS_URL || "redis://localhost:6379");
const GSC_LEVELS = new Set<GscLevel>([
  "daily",
  "daily_query",
  "daily_page",
  "daily_query_page",
  "daily_country",
  "daily_query_country",
  "daily_page_country",
]);
const POSTGRES_INSERT_PARAMETER_BUDGET = 60_000;
const UNASSIGNED_BACKFILL_REQUIRED_LEVEL_PAIRS: Array<
  readonly [GscLevel, GscLevel]
> = [
  ["daily", "daily_query"],
  ["daily_country", "daily_query_country"],
  ["daily_page", "daily_query_page"],
];
const UNASSIGNED_BACKFILL_RELEVANT_LEVELS = new Set<GscLevel>(
  UNASSIGNED_BACKFILL_REQUIRED_LEVEL_PAIRS.flat(),
);

export function shouldQueueUnassignedKeywordDeriveForBackfill(args: {
  completedLevels: Iterable<GscLevel>;
  completedLevel: GscLevel;
}) {
  if (!UNASSIGNED_BACKFILL_RELEVANT_LEVELS.has(args.completedLevel)) {
    return false;
  }

  const completedLevels = new Set(args.completedLevels);
  completedLevels.add(args.completedLevel);

  return UNASSIGNED_BACKFILL_REQUIRED_LEVEL_PAIRS.every(([total, query]) => {
    return completedLevels.has(total) && completedLevels.has(query);
  });
}

export function chunkRowsForInsert<T>(
  rows: T[],
  parametersPerRow: number,
): T[][] {
  if (parametersPerRow < 1) {
    throw new Error("parametersPerRow must be greater than 0");
  }

  const maxRowsPerInsert = Math.max(
    1,
    Math.floor(POSTGRES_INSERT_PARAMETER_BUDGET / parametersPerRow),
  );
  const chunks: T[][] = [];

  for (let index = 0; index < rows.length; index += maxRowsPerInsert) {
    chunks.push(rows.slice(index, index + maxRowsPerInsert));
  }

  return chunks;
}

async function updateBackfillJobStatus(
  projectGscPropertyId: number,
  level: GscLevel,
  values: Parameters<typeof updateBackfillJobStatusService>[2],
) {
  await updateBackfillJobStatusService(projectGscPropertyId, level, values);
}

async function loadCompletedUnassignedBackfillLevels(
  projectGscPropertyId: number,
) {
  return loadCompletedUnassignedBackfillLevelsForKinds(
    projectGscPropertyId,
    Array.from(UNASSIGNED_BACKFILL_RELEVANT_LEVELS),
  );
}

interface GscBackfillJob {
  data: {
    projectGscPropertyId: number;
    level: GscLevel;
    projectId: number;
  };
  updateProgress(progress: number): Promise<void>;
}

export async function updateJobProgress(
  job: Pick<GscBackfillJob, "updateProgress">,
  progress: number,
) {
  await job.updateProgress(progress);
}

export async function processGscBackfill(job: GscBackfillJob) {
  const { projectGscPropertyId, level, projectId } = job.data;
  console.log(
    `[gscBackfill] Processing ${level} for property ${projectGscPropertyId}`,
  );

  try {
    if (!GSC_LEVELS.has(level)) {
      throw new Error(`Unsupported GSC level: ${level}`);
    }

    await updateBackfillJobStatus(projectGscPropertyId, level, {
      status: "running",
      startedAt: new Date(),
      payload: { level, percentComplete: 0 },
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

    // Determine date range
    const backfillMonths = property.backfillMonths || 3;
    const endDate = new Date();
    const startDate = new Date();
    startDate.setMonth(startDate.getMonth() - backfillMonths);

    const startDateStr = startDate.toISOString().split("T")[0];
    const endDateStr = endDate.toISOString().split("T")[0];

    console.log(
      `[gscBackfill] Fetching ${level} from ${startDateStr} to ${endDateStr}`,
    );
    await publishProjectEvent(
      projectId,
      createProgressEvent(`gsc-backfill ${level}`, 0, 0, level),
      { projectGscPropertyId },
    );

    // Paginate through results
    let allRows = 0;
    let pageCount = 0;
    let startRow = 0;
    const pageSize = 25000;
    const startTime = Date.now();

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
      for (const rowChunk of chunkRowsForInsert(
        rows,
        parametersPerRowForLevel(level),
      )) {
        await persistGscLevelRows(level, property.id, rowChunk);
      }

      allRows += rows.length;
      pageCount += 1;
      startRow += rows.length;

      // Emit progress event every 10 batches
      if (pageCount % 10 === 0) {
        const elapsedSeconds = (Date.now() - startTime) / 1000;
        const percentComplete = Math.min((allRows / 250000) * 100, 100);
        const rowsPerSecond = allRows / elapsedSeconds;
        const remainingRows = Math.max(0, 250000 - allRows);
        const etaSeconds =
          remainingRows > 0 ? Math.ceil(remainingRows / rowsPerSecond) : 0;

        const progressEvent = createProgressEvent(
          `gsc-backfill ${level}`,
          percentComplete,
          etaSeconds,
          level,
        );
        await updateBackfillJobStatus(projectGscPropertyId, level, {
          status: "running",
          payload: { level, percentComplete },
        });
        await publishProjectEvent(projectId, progressEvent, {
          projectGscPropertyId,
        });
        console.log(
          `[gscBackfill] Progress: ${percentComplete.toFixed(1)}% complete, ETA: ${etaSeconds}s`,
        );
      }

      // Update progress
      await updateJobProgress(job, Math.min(allRows / 250000, 100)); // Estimate 100% at 250K rows

      if (rows.length < pageSize) break;
    }

    console.log(`[gscBackfill] Completed ${level}: ${allRows} rows`);

    // Emit completion event
    const completionEvent = createGscBackfillCompleteEvent(
      pageCount,
      allRows,
      level,
    );
    const syncCompletedAt = new Date();
    await updateBackfillJobStatus(projectGscPropertyId, level, {
      status: "completed",
      completedAt: syncCompletedAt,
      payload: { level, percentComplete: 100, totalRowsWritten: allRows },
    });
    await markGscPropertySynced(projectGscPropertyId, syncCompletedAt);
    await publishProjectEvent(projectId, completionEvent, {
      projectGscPropertyId,
    });

    if (
      level === "daily_query" ||
      level === "daily_query_page" ||
      level === "daily_query_country"
    ) {
      await refreshProjectKeywordQueriesForProject(projectId);
    }

    const completedBackfillLevels =
      await loadCompletedUnassignedBackfillLevels(projectGscPropertyId);
    if (
      shouldQueueUnassignedKeywordDeriveForBackfill({
        completedLevels: completedBackfillLevels,
        completedLevel: level,
      })
    ) {
      await queues.unassignedKeywordDerive.add(
        `unassigned-keyword-derive-backfill-${projectGscPropertyId}`,
        {
          projectId,
          projectGscPropertyId,
          startDate: startDateStr,
          endDate: endDateStr,
          triggeredBy: "gsc-backfill",
        },
        {
          attempts: 3,
          backoff: { type: "exponential", delay: 2000 },
          removeOnComplete: true,
        },
      );
    }

    // Kick off page discovery once page-level data exists after initial backfill.
    if (level === "daily_page") {
      await queues.pageDiscovery.add(
        `page-discovery-on-backfill-${projectGscPropertyId}`,
        {
          projectGscPropertyId,
          discoverySources: ["gsc", "sitemap"],
          triggeredBy: "gsc-backfill",
        },
        {
          attempts: 2,
          backoff: { type: "exponential", delay: 5000 },
          removeOnComplete: true,
        },
      );
    }

    return { success: true };
  } catch (error) {
    const err = error as { message?: string; code?: string };

    // Handle rate limit errors specifically
    if (err instanceof GscClientError && err.code === "RATE_LIMIT") {
      console.error(
        `[gscBackfill] Rate limit exceeded for property ${projectGscPropertyId}:`,
        err.message,
      );

      // Publish rate limit error event
      const errorEvent = createErrorEvent(
        `GSC rate limit exceeded: ${err.message}. Backfill paused.`,
      );
      await updateBackfillJobStatus(projectGscPropertyId, level, {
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
        `[gscBackfill] GSC client error for property ${projectGscPropertyId}:`,
        err.code,
        err.message,
      );

      if (isGscReauthorizationRequiredError(err)) {
        const message = `${err.message} Backfill stopped until the connection is refreshed.`;
        const errorEvent = createErrorEvent(message);
        await updateBackfillJobStatus(projectGscPropertyId, level, {
          status: "failed",
          errorMessage: message,
        });
        await publishProjectEvent(projectId, errorEvent, {
          projectGscPropertyId,
        });
        await notifyGscAuthExpired({
          projectId,
          projectGscPropertyId,
          trigger: "gsc-backfill",
        });

        throw new UnrecoverableError(message);
      }

      const errorEvent = createErrorEvent(
        `GSC error (${err.code}): ${err.message}`,
      );
      await updateBackfillJobStatus(projectGscPropertyId, level, {
        status: "failed",
        errorMessage: err.message,
      });
      await publishProjectEvent(projectId, errorEvent, {
        projectGscPropertyId,
      });

      throw err;
    }

    // Handle other errors
    console.error(
      `[gscBackfill] Error processing property ${projectGscPropertyId}:`,
      err,
    );

    const errorEvent = createErrorEvent(
      `Backfill failed: ${err?.message || "Unknown error"}`,
    );
    await updateBackfillJobStatus(projectGscPropertyId, level, {
      status: "failed",
      errorMessage: err?.message || "Unknown error",
    });
    await publishProjectEvent(projectId, errorEvent, { projectGscPropertyId });

    throw error;
  }
}
