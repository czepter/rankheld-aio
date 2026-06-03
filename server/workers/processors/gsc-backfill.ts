import { db } from "#server/db";
import {
  gscDaily,
  gscDailyQuery,
  gscDailyPage,
  gscDailyQueryPage,
  gscDailyCountry,
  gscDailyQueryCountry,
  gscDailyPageCountry,
  projectGscProperties,
} from "#server/db/schema.postgres";
import { eq, sql } from "drizzle-orm";
import { GscClient, GscClientError } from "../lib/gsc-client";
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

interface GscBackfillJob {
  data: {
    projectGscPropertyId: number;
    level: GscLevel;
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
    if (!GSC_LEVELS.has(level)) {
      throw new Error(`Unsupported GSC level: ${level}`);
    }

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
                clicks: sql.raw(`EXCLUDED.clicks`),
                impressions: sql.raw(`EXCLUDED.impressions`),
                ctr: sql.raw(`EXCLUDED.ctr`),
                position: sql.raw(`EXCLUDED.position`),
              },
            })
            .execute();
          break;
        case "daily_query":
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
                clicks: sql.raw(`EXCLUDED.clicks`),
                impressions: sql.raw(`EXCLUDED.impressions`),
                ctr: sql.raw(`EXCLUDED.ctr`),
                position: sql.raw(`EXCLUDED.position`),
              },
            })
            .execute();
          break;
        case "daily_page":
          await db
            .insert(gscDailyPage)
            .values(
              rows.map((row) => ({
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
          break;
        case "daily_query_page":
          await db
            .insert(gscDailyQueryPage)
            .values(
              rows.map((row) => ({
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
          break;
        case "daily_country":
          await db
            .insert(gscDailyCountry)
            .values(
              rows.map((row) => ({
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
          break;
        case "daily_query_country":
          await db
            .insert(gscDailyQueryCountry)
            .values(
              rows.map((row) => ({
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
          break;
        case "daily_page_country":
          await db
            .insert(gscDailyPageCountry)
            .values(
              rows.map((row) => ({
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
