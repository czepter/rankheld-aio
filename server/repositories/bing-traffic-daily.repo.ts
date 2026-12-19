import { and, asc, eq, gte, lte, sql } from "drizzle-orm";

import { db } from "#server/db";
import { bingTrafficDaily } from "#server/db/schema.postgres";

import { chunkForInsert } from "./bing-insert-chunks";

export type BingTrafficDailyRow = typeof bingTrafficDaily.$inferSelect;
export type NewBingTrafficDaily = typeof bingTrafficDaily.$inferInsert;

const PARAMETERS_PER_ROW = 5;

/** Upserts on (site, date); the newest fetch wins. */
export async function upsertRows(
  rows: readonly NewBingTrafficDaily[],
): Promise<void> {
  for (const chunk of chunkForInsert(rows, PARAMETERS_PER_ROW)) {
    await db
      .insert(bingTrafficDaily)
      .values([...chunk])
      .onConflictDoUpdate({
        target: [bingTrafficDaily.projectBingSiteId, bingTrafficDaily.date],
        set: {
          clicks: sql`excluded.clicks`,
          impressions: sql`excluded.impressions`,
          fetchedAt: sql`now()`,
        },
      })
      .execute();
  }
}

export async function range(
  siteId: number,
  from: string,
  to: string,
): Promise<BingTrafficDailyRow[]> {
  return db
    .select()
    .from(bingTrafficDaily)
    .where(
      and(
        eq(bingTrafficDaily.projectBingSiteId, siteId),
        gte(bingTrafficDaily.date, from),
        lte(bingTrafficDaily.date, to),
      ),
    )
    .orderBy(asc(bingTrafficDaily.date));
}

export async function coverage(siteId: number): Promise<{
  firstDate: string | null;
  lastDate: string | null;
  days: number;
}> {
  const [row] = await db
    .select({
      firstDate: sql<string | null>`min(${bingTrafficDaily.date})::text`,
      lastDate: sql<string | null>`max(${bingTrafficDaily.date})::text`,
      days: sql<number>`count(*)::int`,
    })
    .from(bingTrafficDaily)
    .where(eq(bingTrafficDaily.projectBingSiteId, siteId));
  return {
    firstDate: row?.firstDate ?? null,
    lastDate: row?.lastDate ?? null,
    days: row?.days ?? 0,
  };
}

