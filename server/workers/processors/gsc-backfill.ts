import { db } from "#server/db";
import {
  gscDaily,
  gscDailyQuery,
  projectGscProperties,
} from "#server/db/schema.postgres";
import { eq } from "drizzle-orm";
import { GscClient, GscClientError } from "../lib/gsc-client";
import { decryptToken } from "#server/utils/gsc-oauth";
import {
  publishProjectEvent,
  createProgressEvent,
  createGscBackfillCompleteEvent,
  createErrorEvent,
  createGscRateLimitErrorEvent,
} from "#server/utils/events";
import { Redis } from "ioredis";
import type { GscLevel } from "~/shared/types/gsc";

const redis = new Redis(process.env.REDIS_URL || "redis://localhost:6379");

interface GscBackfillJob {
  data: {
    projectGscPropertyId: number;
    level: string;
    projectId: number;
  };
  progress(percent: number): Promise<void>;
}

export async function processGscBackfill(job: GscBackfillJob) {
  const { projectGscPropertyId, level, projectId } = job.data;
  console.log(
    `[gscBackfill] Processing ${level} for property ${projectGscPropertyId}`,
  );

  try {
    // Load property and connection
    const property = await db.query.projectGscProperties.findFirst({
      where: eq(projectGscProperties.id, projectGscPropertyId),
      with: { gscConnection: true },
    });

    if (!property) throw new Error(`Property ${projectGscPropertyId} not found`);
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

    // Paginate through results
    let allRows = 0;
    let pageCount = 0;
    let startRow = 0;
    const pageSize = 25000;
    const startTime = Date.now();

    while (true) {
      const rows = await client.query(
        property.propertyUrl,
        level as GscLevel,
        startDateStr,
        endDateStr,
        startRow,
        property.id,
      );
      if (rows.length === 0) break;

      // Upsert into appropriate hypertable
      if (level === "daily") {
        await db
          .insert(gscDaily)
          .values(
            rows.map((row) => ({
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
              clicks: rows[0].clicks,
              impressions: rows[0].impressions,
              ctr: rows[0].ctr,
              position: rows[0].position,
            },
          })
          .execute();
      } else if (level === "daily_query") {
        await db
          .insert(gscDailyQuery)
          .values(
            rows.map((row) => ({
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
              clicks: rows[0].clicks,
              impressions: rows[0].impressions,
              ctr: rows[0].ctr,
              position: rows[0].position,
            },
          })
          .execute();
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
          "gsc-backfill",
          percentComplete,
          etaSeconds,
        );
        await publishProjectEvent(projectId, progressEvent);
        console.log(
          `[gscBackfill] Progress: ${percentComplete.toFixed(1)}% complete, ETA: ${etaSeconds}s`,
        );
      }

      // Update progress
      await job.progress(Math.min(allRows / 250000, 100)); // Estimate 100% at 250K rows

      if (rows.length < pageSize) break;
    }

    console.log(`[gscBackfill] Completed ${level}: ${allRows} rows`);

    // Emit completion event
    const completionEvent = createGscBackfillCompleteEvent(
      pageCount,
      allRows,
      level,
    );
    await publishProjectEvent(projectId, completionEvent);

    return { success: true };
  } catch (error) {
    const err = error as { message?: string; code?: string };

    // Handle rate limit errors specifically
    if (err instanceof GscClientError && err.code === "RATE_LIMIT") {
      console.error(`[gscBackfill] Rate limit exceeded for property ${projectGscPropertyId}:`, err.message);

      // Publish rate limit error event
      const errorEvent = createErrorEvent(
        `GSC rate limit exceeded: ${err.message}. Backfill paused.`,
      );
      await publishProjectEvent(projectId, errorEvent);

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

      const errorEvent = createErrorEvent(
        `GSC error (${err.code}): ${err.message}`,
      );
      await publishProjectEvent(projectId, errorEvent);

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
    await publishProjectEvent(projectId, errorEvent);

    throw error;
  }
}
