import { db } from "#server/db";
import { UnrecoverableError } from "bullmq";
import {
  gscDaily,
  gscDailyQuery,
  gscDailyPage,
  gscDailyQueryPage,
  gscDailyCountry,
  gscDailyQueryCountry,
  gscDailyPageCountry,
  projectGscProperties,
  syncJobs,
} from "#server/db/schema.postgres";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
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
} from "#server/utils/events";
import { Redis } from "ioredis";
import type { GscLevel } from "~/shared/types/gsc";
import { queues } from "../queues";
import { refreshProjectKeywordQueriesForProject } from "#server/utils/project-keyword-queries";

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
  values: Partial<typeof syncJobs.$inferInsert>,
) {
  await db
    .update(syncJobs)
    .set(values)
    .where(
      sql`${syncJobs.id} = (
        select max(${syncJobs.id})
        from ${syncJobs}
        where ${syncJobs.projectGscPropertyId} = ${projectGscPropertyId}
          and ${syncJobs.kind} = ${`gsc-backfill:${level}`}
      )`,
    )
    .execute();
}

async function loadCompletedUnassignedBackfillLevels(
  projectGscPropertyId: number,
) {
  const relevantKinds = Array.from(UNASSIGNED_BACKFILL_RELEVANT_LEVELS).map(
    (level) => `gsc-backfill:${level}`,
  );
  const latestRows = await db
    .select({
      kind: syncJobs.kind,
      status: syncJobs.status,
    })
    .from(syncJobs)
    .where(
      and(
        eq(syncJobs.projectGscPropertyId, projectGscPropertyId),
        inArray(syncJobs.kind, relevantKinds),
      ),
    )
    .orderBy(desc(syncJobs.id))
    .execute();
  const latestStatusByKind = new Map<string, string>();

  for (const row of latestRows) {
    if (!latestStatusByKind.has(row.kind)) {
      latestStatusByKind.set(row.kind, row.status);
    }
  }

  const completedLevels = new Set<GscLevel>();

  for (const [kind, status] of latestStatusByKind) {
    if (status !== "completed") continue;

    const level = kind.replace("gsc-backfill:", "") as GscLevel;
    if (UNASSIGNED_BACKFILL_RELEVANT_LEVELS.has(level)) {
      completedLevels.add(level);
    }
  }

  return completedLevels;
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
    const property = await db.query.projectGscProperties.findFirst({
      where: eq(projectGscProperties.id, projectGscPropertyId),
      with: { gscConnection: true },
    });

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
      switch (level) {
        case "daily":
          for (const rowChunk of chunkRowsForInsert(rows, 6)) {
            await db
              .insert(gscDaily)
              .values(
                rowChunk.map((row) => ({
                  projectGscPropertyId: property.id,
                  date: row.keys?.[0] || "",
                  clicks: row.clicks,
                  impressions: row.impressions,
                  ctr: row.ctr,
                  position: row.position,
                })),
              )
              .onConflictDoUpdate({
                target: [gscDaily.projectGscPropertyId, gscDaily.date],
                set: {
                  clicks: sql.raw(`EXCLUDED.clicks`),
                  impressions: sql.raw(`EXCLUDED.impressions`),
                  ctr: sql.raw(`EXCLUDED.ctr`),
                  position: sql.raw(`EXCLUDED.position`),
                },
              })
              .execute();
          }
          break;
        case "daily_query":
          for (const rowChunk of chunkRowsForInsert(rows, 7)) {
            await db
              .insert(gscDailyQuery)
              .values(
                rowChunk.map((row) => ({
                  projectGscPropertyId: property.id,
                  date: row.keys?.[0] || "",
                  query: row.keys?.[1] || "",
                  clicks: row.clicks,
                  impressions: row.impressions,
                  ctr: row.ctr,
                  position: row.position,
                })),
              )
              .onConflictDoUpdate({
                target: [
                  gscDailyQuery.projectGscPropertyId,
                  gscDailyQuery.date,
                  gscDailyQuery.query,
                ],
                set: {
                  clicks: sql.raw(`EXCLUDED.clicks`),
                  impressions: sql.raw(`EXCLUDED.impressions`),
                  ctr: sql.raw(`EXCLUDED.ctr`),
                  position: sql.raw(`EXCLUDED.position`),
                },
              })
              .execute();
          }
          break;
        case "daily_page":
          for (const rowChunk of chunkRowsForInsert(rows, 8)) {
            await db
              .insert(gscDailyPage)
              .values(
                rowChunk.map((row) => ({
                  projectGscPropertyId: property.id,
                  date: row.keys?.[0] || "",
                  pageUrl: row.keys?.[1] || "",
                  pageId: null,
                  clicks: row.clicks,
                  impressions: row.impressions,
                  ctr: row.ctr,
                  position: row.position,
                })),
              )
              .onConflictDoUpdate({
                target: [
                  gscDailyPage.projectGscPropertyId,
                  gscDailyPage.date,
                  gscDailyPage.pageUrl,
                ],
                set: {
                  clicks: sql.raw(`EXCLUDED.clicks`),
                  impressions: sql.raw(`EXCLUDED.impressions`),
                  ctr: sql.raw(`EXCLUDED.ctr`),
                  position: sql.raw(`EXCLUDED.position`),
                },
              })
              .execute();
          }
          break;
        case "daily_query_page":
          for (const rowChunk of chunkRowsForInsert(rows, 9)) {
            await db
              .insert(gscDailyQueryPage)
              .values(
                rowChunk.map((row) => ({
                  projectGscPropertyId: property.id,
                  date: row.keys?.[0] || "",
                  query: row.keys?.[1] || "",
                  pageUrl: row.keys?.[2] || "",
                  pageId: null,
                  clicks: row.clicks,
                  impressions: row.impressions,
                  ctr: row.ctr,
                  position: row.position,
                })),
              )
              .onConflictDoUpdate({
                target: [
                  gscDailyQueryPage.projectGscPropertyId,
                  gscDailyQueryPage.date,
                  gscDailyQueryPage.query,
                  gscDailyQueryPage.pageUrl,
                ],
                set: {
                  clicks: sql.raw(`EXCLUDED.clicks`),
                  impressions: sql.raw(`EXCLUDED.impressions`),
                  ctr: sql.raw(`EXCLUDED.ctr`),
                  position: sql.raw(`EXCLUDED.position`),
                },
              })
              .execute();
          }
          break;
        case "daily_country":
          for (const rowChunk of chunkRowsForInsert(rows, 7)) {
            await db
              .insert(gscDailyCountry)
              .values(
                rowChunk.map((row) => ({
                  projectGscPropertyId: property.id,
                  date: row.keys?.[0] || "",
                  country: row.keys?.[1] || "",
                  clicks: row.clicks,
                  impressions: row.impressions,
                  ctr: row.ctr,
                  position: row.position,
                })),
              )
              .onConflictDoUpdate({
                target: [
                  gscDailyCountry.projectGscPropertyId,
                  gscDailyCountry.date,
                  gscDailyCountry.country,
                ],
                set: {
                  clicks: sql.raw(`EXCLUDED.clicks`),
                  impressions: sql.raw(`EXCLUDED.impressions`),
                  ctr: sql.raw(`EXCLUDED.ctr`),
                  position: sql.raw(`EXCLUDED.position`),
                },
              })
              .execute();
          }
          break;
        case "daily_query_country":
          for (const rowChunk of chunkRowsForInsert(rows, 8)) {
            await db
              .insert(gscDailyQueryCountry)
              .values(
                rowChunk.map((row) => ({
                  projectGscPropertyId: property.id,
                  date: row.keys?.[0] || "",
                  query: row.keys?.[1] || "",
                  country: row.keys?.[2] || "",
                  clicks: row.clicks,
                  impressions: row.impressions,
                  ctr: row.ctr,
                  position: row.position,
                })),
              )
              .onConflictDoUpdate({
                target: [
                  gscDailyQueryCountry.projectGscPropertyId,
                  gscDailyQueryCountry.date,
                  gscDailyQueryCountry.query,
                  gscDailyQueryCountry.country,
                ],
                set: {
                  clicks: sql.raw(`EXCLUDED.clicks`),
                  impressions: sql.raw(`EXCLUDED.impressions`),
                  ctr: sql.raw(`EXCLUDED.ctr`),
                  position: sql.raw(`EXCLUDED.position`),
                },
              })
              .execute();
          }
          break;
        case "daily_page_country":
          for (const rowChunk of chunkRowsForInsert(rows, 9)) {
            await db
              .insert(gscDailyPageCountry)
              .values(
                rowChunk.map((row) => ({
                  projectGscPropertyId: property.id,
                  date: row.keys?.[0] || "",
                  pageUrl: row.keys?.[1] || "",
                  pageId: null,
                  country: row.keys?.[2] || "",
                  clicks: row.clicks,
                  impressions: row.impressions,
                  ctr: row.ctr,
                  position: row.position,
                })),
              )
              .onConflictDoUpdate({
                target: [
                  gscDailyPageCountry.projectGscPropertyId,
                  gscDailyPageCountry.date,
                  gscDailyPageCountry.pageUrl,
                  gscDailyPageCountry.country,
                ],
                set: {
                  clicks: sql.raw(`EXCLUDED.clicks`),
                  impressions: sql.raw(`EXCLUDED.impressions`),
                  ctr: sql.raw(`EXCLUDED.ctr`),
                  position: sql.raw(`EXCLUDED.position`),
                },
              })
              .execute();
          }
          break;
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
    await db
      .update(projectGscProperties)
      .set({
        lastSyncAt: syncCompletedAt,
        lastSyncStatus: "completed",
      })
      .where(eq(projectGscProperties.id, projectGscPropertyId))
      .execute();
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
