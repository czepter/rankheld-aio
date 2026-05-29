import { db } from "#server/db";
import {
  gscDaily,
  gscDailyQuery,
  projectGscProperties,
} from "#server/db/schema.postgres";
import { eq } from "drizzle-orm";
import { GscClient } from "../lib/gsc-client";
import { decryptToken } from "#server/utils/gsc-oauth";
import { Redis } from "ioredis";
import type { GscLevel } from "~/shared/types/gsc";

const redis = new Redis(process.env.REDIS_URL || "redis://localhost:6379");

interface GscBackfillJob {
  data: {
    projectGscPropertyId: number;
    level: string;
  };
  progress(percent: number): Promise<void>;
}

export async function processGscBackfill(job: GscBackfillJob) {
  const { projectGscPropertyId, level } = job.data;
  console.log(
    `[gscBackfill] Processing ${level} for property ${projectGscPropertyId}`,
  );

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
  let startRow = 0;
  const pageSize = 25000;

  while (true) {
    const rows = await client.query(
      property.propertyUrl,
      level as GscLevel,
      startDateStr,
      endDateStr,
      startRow,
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
    startRow += rows.length;

    // Update progress
    await job.progress(Math.min(startRow / 250000, 100)); // Estimate 100% at 250K rows

    if (rows.length < pageSize) break;
  }

  console.log(`[gscBackfill] Completed ${level}: ${allRows} rows`);
  return { level, rowsWritten: allRows };
}
