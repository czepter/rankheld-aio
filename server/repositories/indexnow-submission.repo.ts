import { and, count, desc, eq, gt, gte, lt, sql } from "drizzle-orm";

import { db } from "#server/db";
import { indexnowSubmissions } from "#server/db/schema.postgres";

export type IndexNowSubmissionRow = typeof indexnowSubmissions.$inferSelect;
export type NewIndexNowSubmissionRow = typeof indexnowSubmissions.$inferInsert;

export async function insert(
  values: NewIndexNowSubmissionRow,
): Promise<IndexNowSubmissionRow> {
  const [row] = await db.insert(indexnowSubmissions).values(values).returning();
  return row!;
}

export async function listByProjectId(
  projectId: number,
  { limit, offset }: { limit: number; offset: number },
): Promise<IndexNowSubmissionRow[]> {
  return db
    .select()
    .from(indexnowSubmissions)
    .where(eq(indexnowSubmissions.projectId, projectId))
    .orderBy(desc(indexnowSubmissions.createdAt), desc(indexnowSubmissions.id))
    .limit(limit)
    .offset(offset);
}

export async function countByProjectId(projectId: number): Promise<number> {
  const [row] = await db
    .select({ total: count() })
    .from(indexnowSubmissions)
    .where(eq(indexnowSubmissions.projectId, projectId));
  return row?.total ?? 0;
}

/**
 * URLs automatic runs sent since `since` (the start of the UTC day), whatever
 * the answer was: a request that failed may have reached the engine, and an
 * outage must not turn into an unbounded stream of retries.
 */
export async function sumAutoUrlsSince(
  projectId: number,
  since: Date,
): Promise<number> {
  const [row] = await db
    .select({
      total: sql<number>`coalesce(sum(${indexnowSubmissions.urlCount}), 0)::int`,
    })
    .from(indexnowSubmissions)
    .where(
      and(
        eq(indexnowSubmissions.projectId, projectId),
        eq(indexnowSubmissions.source, "auto"),
        gte(indexnowSubmissions.createdAt, since),
      ),
    );
  return row?.total ?? 0;
}

/** Rows of every project older than `cutoff`. */
export async function deleteOlderThan(cutoff: Date): Promise<number> {
  const rows = await db
    .delete(indexnowSubmissions)
    .where(lt(indexnowSubmissions.createdAt, cutoff))
    .returning({ id: indexnowSubmissions.id });
  return rows.length;
}

/**
 * When URLs were last sent, and how many of those sent since `since` were
 * accepted. Rows that sent nothing do not count.
 */
export async function recentStats(
  projectId: number,
  since: Date,
): Promise<{ lastSentAt: Date | null; acceptedUrls: number }> {
  const [last] = await db
    .select({ createdAt: indexnowSubmissions.createdAt })
    .from(indexnowSubmissions)
    .where(
      and(
        eq(indexnowSubmissions.projectId, projectId),
        gt(indexnowSubmissions.urlCount, 0),
      ),
    )
    .orderBy(desc(indexnowSubmissions.createdAt))
    .limit(1);
  const [sum] = await db
    .select({
      total: sql<number>`coalesce(sum(${indexnowSubmissions.urlCount}), 0)::int`,
    })
    .from(indexnowSubmissions)
    .where(
      and(
        eq(indexnowSubmissions.projectId, projectId),
        eq(indexnowSubmissions.result, "accepted"),
        gte(indexnowSubmissions.createdAt, since),
      ),
    );
  return {
    lastSentAt: last?.createdAt ?? null,
    acceptedUrls: sum?.total ?? 0,
  };
}
