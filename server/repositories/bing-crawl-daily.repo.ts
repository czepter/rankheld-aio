import { and, asc, desc, eq, gte, lte, sql } from "drizzle-orm";

import { db } from "#server/db";
import { bingCrawlDaily } from "#server/db/schema.postgres";

import { chunkForInsert } from "./bing-insert-chunks";

export type BingCrawlDailyRow = typeof bingCrawlDaily.$inferSelect;
export type NewBingCrawlDaily = typeof bingCrawlDaily.$inferInsert;

const PARAMETERS_PER_ROW = 15;

/** Upserts on (site, date); the newest fetch wins. */
export async function upsertRows(
  rows: readonly NewBingCrawlDaily[],
): Promise<void> {
  for (const chunk of chunkForInsert(rows, PARAMETERS_PER_ROW)) {
    await db
      .insert(bingCrawlDaily)
      .values([...chunk])
      .onConflictDoUpdate({
        target: [bingCrawlDaily.projectBingSiteId, bingCrawlDaily.date],
        set: {
          crawledPages: sql`excluded.crawled_pages`,
          crawlErrors: sql`excluded.crawl_errors`,
          inIndex: sql`excluded.in_index`,
          inLinks: sql`excluded.in_links`,
          code2xx: sql`excluded.code_2xx`,
          code301: sql`excluded.code_301`,
          code302: sql`excluded.code_302`,
          code4xx: sql`excluded.code_4xx`,
          code5xx: sql`excluded.code_5xx`,
          allOtherCodes: sql`excluded.all_other_codes`,
          blockedByRobotsTxt: sql`excluded.blocked_by_robots_txt`,
          containsMalware: sql`excluded.contains_malware`,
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
): Promise<BingCrawlDailyRow[]> {
  return db
    .select()
    .from(bingCrawlDaily)
    .where(
      and(
        eq(bingCrawlDaily.projectBingSiteId, siteId),
        gte(bingCrawlDaily.date, from),
        lte(bingCrawlDaily.date, to),
      ),
    )
    .orderBy(asc(bingCrawlDaily.date));
}

export async function latest(
  siteId: number,
): Promise<BingCrawlDailyRow | null> {
  const rows = await db
    .select()
    .from(bingCrawlDaily)
    .where(eq(bingCrawlDaily.projectBingSiteId, siteId))
    .orderBy(desc(bingCrawlDaily.date))
    .limit(1);
  return rows[0] ?? null;
}
