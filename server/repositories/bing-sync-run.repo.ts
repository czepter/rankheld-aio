import { and, desc, eq, lt, sql } from "drizzle-orm";

import { db } from "#server/db";
import {
  bingSyncRuns,
  type BingSyncDataset,
  type BingSyncRunStatus,
  type BingSyncTrigger,
} from "#server/db/schema.postgres";

export type BingSyncRunRow = typeof bingSyncRuns.$inferSelect;

export async function insertRun(values: {
  projectBingSiteId: number;
  dataset: BingSyncDataset;
  trigger: BingSyncTrigger;
  bullJobId?: string | null;
}): Promise<BingSyncRunRow> {
  const [row] = await db
    .insert(bingSyncRuns)
    .values({
      projectBingSiteId: values.projectBingSiteId,
      dataset: values.dataset,
      trigger: values.trigger,
      status: "running",
      bullJobId: values.bullJobId ?? null,
    })
    .returning();
  return row!;
}

export async function finishRun(
  id: number,
  values: {
    status: Exclude<BingSyncRunStatus, "running">;
    rowsWritten?: number;
    rowsSkipped?: number;
    errorCode?: string | null;
  },
): Promise<void> {
  await db
    .update(bingSyncRuns)
    .set({
      status: values.status,
      rowsWritten: values.rowsWritten ?? 0,
      rowsSkipped: values.rowsSkipped ?? 0,
      errorCode: values.errorCode ?? null,
      completedAt: new Date(),
    })
    .where(eq(bingSyncRuns.id, id))
    .execute();
}

/** The newest run of each dataset of one site. */
export async function listLatestByDataset(
  siteId: number,
): Promise<BingSyncRunRow[]> {
  return db
    .selectDistinctOn([bingSyncRuns.dataset])
    .from(bingSyncRuns)
    .where(eq(bingSyncRuns.projectBingSiteId, siteId))
    .orderBy(
      bingSyncRuns.dataset,
      desc(bingSyncRuns.startedAt),
      desc(bingSyncRuns.id),
    );
}

export async function listRecent(
  siteId: number,
  limit: number,
): Promise<BingSyncRunRow[]> {
  return db
    .select()
    .from(bingSyncRuns)
    .where(eq(bingSyncRuns.projectBingSiteId, siteId))
    .orderBy(desc(bingSyncRuns.startedAt), desc(bingSyncRuns.id))
    .limit(limit);
}

export async function pruneOlderThan(date: Date): Promise<number> {
  const rows = await db
    .delete(bingSyncRuns)
    .where(lt(bingSyncRuns.startedAt, date))
    .returning({ id: sql<number>`${bingSyncRuns.id}` });
  return rows.length;
}

/**
 * The UTC day of the newest successful run of a dataset. A snapshot that came
 * back empty leaves no rows, so this day is what marks it as taken.
 */
export async function latestOkDay(
  siteId: number,
  dataset: BingSyncRunRow["dataset"],
): Promise<string | null> {
  const [row] = await db
    .select({
      day: sql<
        string | null
      >`(max(${bingSyncRuns.startedAt}) at time zone 'UTC')::date::text`,
    })
    .from(bingSyncRuns)
    .where(
      and(
        eq(bingSyncRuns.projectBingSiteId, siteId),
        eq(bingSyncRuns.dataset, dataset),
        eq(bingSyncRuns.status, "ok"),
      ),
    );
  return row?.day ?? null;
}
