import { and, count, desc, eq, gte, lt, sql } from "drizzle-orm";

import { db } from "#server/db";
import { bingUrlSubmissions } from "#server/db/schema.postgres";

export type BingUrlSubmissionRow = typeof bingUrlSubmissions.$inferSelect;
export type NewBingUrlSubmission = typeof bingUrlSubmissions.$inferInsert;

export async function insert(
  values: NewBingUrlSubmission,
): Promise<BingUrlSubmissionRow> {
  const [row] = await db.insert(bingUrlSubmissions).values(values).returning();
  return row!;
}

export async function listByProject(
  projectId: number,
  { limit, offset }: { limit: number; offset: number },
): Promise<BingUrlSubmissionRow[]> {
  return db
    .select()
    .from(bingUrlSubmissions)
    .where(eq(bingUrlSubmissions.projectId, projectId))
    .orderBy(desc(bingUrlSubmissions.createdAt), desc(bingUrlSubmissions.id))
    .limit(limit)
    .offset(offset);
}

export async function countByProject(projectId: number): Promise<number> {
  const [row] = await db
    .select({ total: count() })
    .from(bingUrlSubmissions)
    .where(eq(bingUrlSubmissions.projectId, projectId));
  return row?.total ?? 0;
}

/** URLs actually sent for the site since `since` (the start of the UTC day). */
export async function sumSentSince(
  siteId: number,
  since: Date,
): Promise<number> {
  const [row] = await db
    .select({
      total: sql<number>`coalesce(sum(${bingUrlSubmissions.urlCount}), 0)::int`,
    })
    .from(bingUrlSubmissions)
    .where(
      and(
        eq(bingUrlSubmissions.projectBingSiteId, siteId),
        eq(bingUrlSubmissions.result, "sent"),
        gte(bingUrlSubmissions.createdAt, since),
      ),
    );
  return row?.total ?? 0;
}

export async function pruneOlderThan(date: Date): Promise<number> {
  const rows = await db
    .delete(bingUrlSubmissions)
    .where(lt(bingUrlSubmissions.createdAt, date))
    .returning({ id: bingUrlSubmissions.id });
  return rows.length;
}
