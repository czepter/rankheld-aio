import { desc, inArray, count } from "drizzle-orm";

import { db } from "#server/db";
import { pageComparisonBacklinkReads } from "#server/db/schema.postgres";

export type BacklinkReadRow = Omit<
  typeof pageComparisonBacklinkReads.$inferSelect,
  "costUsd"
> & { costUsd: number | null };

export type NewBacklinkRead = {
  pageId: number;
  projectId: number;
  found: boolean;
  backlinks: number | null;
  referringDomains: number | null;
  referringPages: number | null;
  rank: number | null;
  backlinksSpamScore: number | null;
  cached: boolean;
  costUsd: number | null;
  ledgerEntryId: number | null;
  fetchedAt?: Date;
};

type RawRow = typeof pageComparisonBacklinkReads.$inferSelect;

const toRow = (row: RawRow): BacklinkReadRow => ({
  ...row,
  costUsd: row.costUsd === null ? null : Number(row.costUsd),
});

export async function insertRead(
  row: NewBacklinkRead,
): Promise<BacklinkReadRow> {
  const [inserted] = await db
    .insert(pageComparisonBacklinkReads)
    .values({
      ...row,
      costUsd: row.costUsd === null ? null : String(row.costUsd),
    })
    .returning();
  return toRow(inserted!);
}

/** The newest read of each page. */
export async function latestByPageIds(
  pageIds: number[],
): Promise<Map<number, BacklinkReadRow>> {
  if (pageIds.length === 0) return new Map();
  const rows = await db
    .selectDistinctOn([pageComparisonBacklinkReads.pageId])
    .from(pageComparisonBacklinkReads)
    .where(inArray(pageComparisonBacklinkReads.pageId, pageIds))
    .orderBy(
      pageComparisonBacklinkReads.pageId,
      desc(pageComparisonBacklinkReads.fetchedAt),
      desc(pageComparisonBacklinkReads.id),
    );
  return new Map(rows.map((row) => [row.pageId, toRow(row)]));
}

export async function countByPageIds(
  pageIds: number[],
): Promise<Map<number, number>> {
  if (pageIds.length === 0) return new Map();
  const rows = await db
    .select({
      pageId: pageComparisonBacklinkReads.pageId,
      total: count(),
    })
    .from(pageComparisonBacklinkReads)
    .where(inArray(pageComparisonBacklinkReads.pageId, pageIds))
    .groupBy(pageComparisonBacklinkReads.pageId);
  return new Map(rows.map((row) => [row.pageId, row.total]));
}
