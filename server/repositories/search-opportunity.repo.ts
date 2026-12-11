import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";

import { db } from "#server/db";
import { pages, searchOpportunities } from "#server/db/schema.postgres";

export type SearchOpportunityRow = typeof searchOpportunities.$inferSelect;
/** A stored row with the identity of the project's page, when it has one. */
export type SearchOpportunityListRow = SearchOpportunityRow & {
  pageCuid: string | null;
  pageTitle: string | null;
};
export type NewSearchOpportunity = typeof searchOpportunities.$inferInsert;

// 15 columns per row against the driver's 65,534 bound parameters: one INSERT
// holds up to 4,000 pages, so a normal project is written in one statement.
const CHUNK = 4000;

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

/** Score, then demand, then URL: the order the job ranked them in. */
export async function listByProject(
  projectId: number,
  options: ListSearchOpportunitiesOptions,
): Promise<SearchOpportunityListRow[]> {
  const rows = await db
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
      desc(searchOpportunities.score),
      desc(searchOpportunities.demandImpressions),
      asc(searchOpportunities.pageUrl),
    )
    .limit(options.limit)
    .offset(options.offset);

  return rows.map((row) => ({
    ...row.opportunity,
    pageCuid: row.pageCuid,
    pageTitle: row.pageTitle,
  }));
}

export type SearchOpportunitySummary = {
  total: number;
  valueMissingCount: number;
  valueBasis: string | null;
  windowStart: string | null;
  windowEnd: string | null;
  computedAt: Date | null;
};

/** Counts and run metadata of a project's rows, in one aggregate. */
export async function summaryForProject(
  projectId: number,
): Promise<SearchOpportunitySummary> {
  const rows = await db
    .select({
      total: sql<string>`count(*)`,
      valueMissingCount: sql<string>`count(*) filter (where ${searchOpportunities.valueRaw} is null)`,
      valueBasis: sql<string | null>`max(${searchOpportunities.valueBasis})`,
      windowStart: sql<string | null>`min(${searchOpportunities.windowStart})`,
      windowEnd: sql<string | null>`max(${searchOpportunities.windowEnd})`,
      computedAt: sql<string | null>`max(${searchOpportunities.computedAt})`,
    })
    .from(searchOpportunities)
    .where(eq(searchOpportunities.projectId, projectId));

  const row = rows[0];
  return {
    total: Number(row?.total ?? 0),
    valueMissingCount: Number(row?.valueMissingCount ?? 0),
    valueBasis: row?.valueBasis ?? null,
    windowStart: row?.windowStart ?? null,
    windowEnd: row?.windowEnd ?? null,
    computedAt: row?.computedAt ? new Date(row.computedAt) : null,
  };
}
