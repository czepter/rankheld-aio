import { and, asc, eq, isNull, sql } from "drizzle-orm";

import { db } from "#server/db";
import { pages, searchOpportunities } from "#server/db/schema.postgres";

export type SearchOpportunityRow = typeof searchOpportunities.$inferSelect;
/** A stored row with the identity of the project's page, when it has one. */
export type SearchOpportunityListRow = SearchOpportunityRow & {
  pageCuid: string | null;
  pageTitle: string | null;
};
export type NewSearchOpportunity = typeof searchOpportunities.$inferInsert;

// 19 columns per row against the driver's 65,534 bound parameters: one INSERT
// holds up to 3,000 pages, so a normal project is written in one statement.
const CHUNK = 3000;

/**
 * Replaces every row of a project in ONE transaction, so a reader sees either
 * the previous run or the new one, never a mix. An empty list clears the
 * project.
 */
export async function replaceForProject(
  projectId: number,
  rows: NewSearchOpportunity[],
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx
      .delete(searchOpportunities)
      .where(eq(searchOpportunities.projectId, projectId));

    for (let i = 0; i < rows.length; i += CHUNK) {
      await tx.insert(searchOpportunities).values(rows.slice(i, i + CHUNK));
    }
  });
}

export async function deleteForProject(projectId: number): Promise<void> {
  await db
    .delete(searchOpportunities)
    .where(eq(searchOpportunities.projectId, projectId));
}

/** Projects that hold rows, so a job can clear those that lost analytics. */
export async function listProjectIdsWithRows(): Promise<number[]> {
  const rows = await db
    .selectDistinct({ projectId: searchOpportunities.projectId })
    .from(searchOpportunities);
  return rows.map((row) => row.projectId);
}

export type ListSearchOpportunitiesOptions = {
  limit: number;
  offset: number;
  /** Only the pages without a business value. */
  valueMissingOnly: boolean;
};

export type SearchOpportunitySummary = {
  total: number;
  valueMissingCount: number;
  valueBasis: string | null;
  windowStart: string | null;
  windowEnd: string | null;
  gaFirstDay: string | null;
  gaLastDay: string | null;
  gaDaysWithData: number | null;
  computedAt: Date | null;
};

/**
 * One page of a project's ranking together with its counts and run metadata,
 * read in ONE repeatable-read transaction so the rows and the totals come
 * from the same run even when the nightly job replaces them in between.
 *
 * Order: score, then demand, then URL, spelled with the same NULLS LAST as
 * the index so the read is an index scan.
 */
export async function readForProject(
  projectId: number,
  options: ListSearchOpportunitiesOptions,
): Promise<{
  rows: SearchOpportunityListRow[];
  summary: SearchOpportunitySummary;
}> {
  return db.transaction(
    async (tx) => {
      const summaryRows = await tx
        .select({
          total: sql<string>`count(*)`,
          valueMissingCount: sql<string>`count(*) filter (where ${searchOpportunities.valueRaw} is null)`,
          valueBasis: sql<
            string | null
          >`max(${searchOpportunities.valueBasis})`,
          windowStart: sql<
            string | null
          >`min(${searchOpportunities.windowStart})`,
          windowEnd: sql<string | null>`max(${searchOpportunities.windowEnd})`,
          gaFirstDay: sql<
            string | null
          >`min(${searchOpportunities.gaFirstDay})`,
          gaLastDay: sql<string | null>`max(${searchOpportunities.gaLastDay})`,
          gaDaysWithData: sql<
            string | null
          >`max(${searchOpportunities.gaDaysWithData})`,
          computedAt: sql<
            string | null
          >`max(${searchOpportunities.computedAt})`,
        })
        .from(searchOpportunities)
        .where(eq(searchOpportunities.projectId, projectId));

      const rows = await tx
        .select({
          opportunity: searchOpportunities,
          pageCuid: pages.cuid,
          pageTitle: pages.title,
        })
        .from(searchOpportunities)
        .leftJoin(pages, eq(pages.id, searchOpportunities.pageId))
        .where(
          and(
            eq(searchOpportunities.projectId, projectId),
            options.valueMissingOnly
              ? isNull(searchOpportunities.valueRaw)
              : undefined,
          ),
        )
        .orderBy(
          sql`${searchOpportunities.score} DESC NULLS LAST`,
          sql`${searchOpportunities.demandImpressions} DESC NULLS LAST`,
          asc(searchOpportunities.pageUrl),
        )
        .limit(options.limit)
        .offset(options.offset);

      const row = summaryRows[0];
      return {
        rows: rows.map((entry) => ({
          ...entry.opportunity,
          pageCuid: entry.pageCuid,
          pageTitle: entry.pageTitle,
        })),
        summary: {
          total: Number(row?.total ?? 0),
          valueMissingCount: Number(row?.valueMissingCount ?? 0),
          valueBasis: row?.valueBasis ?? null,
          windowStart: row?.windowStart ?? null,
          windowEnd: row?.windowEnd ?? null,
          gaFirstDay: row?.gaFirstDay ?? null,
          gaLastDay: row?.gaLastDay ?? null,
          gaDaysWithData:
            row?.gaDaysWithData == null ? null : Number(row.gaDaysWithData),
          computedAt: row?.computedAt ? new Date(row.computedAt) : null,
        },
      };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}
