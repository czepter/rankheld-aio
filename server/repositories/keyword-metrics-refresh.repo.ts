import { and, desc, eq, getTableColumns, inArray, lt, sql } from "drizzle-orm";

import { db } from "#server/db";
import {
  keywordMetricsRefreshes,
  type KeywordMetricsRefreshBatch,
} from "#server/db/schema.postgres";

export type KeywordMetricsRefreshRow =
  typeof keywordMetricsRefreshes.$inferSelect;
export type { KeywordMetricsRefreshBatch };

/** A run without its plan: what progress polling and the DTO need. */
export type KeywordMetricsRefreshProgressRow = Omit<
  KeywordMetricsRefreshRow,
  "batches"
>;

// The plan (`batches`) can hold thousands of keywords; polling never loads it.
const { batches: _batches, ...PROGRESS_COLUMNS } = getTableColumns(
  keywordMetricsRefreshes,
);

export type NewRefresh = {
  projectId: number;
  createdByUserId: string | null;
  target: "saved" | "tracked";
  maxCostUsd: number | null;
  batches: KeywordMetricsRefreshBatch[];
  total: number;
  skippedFresh: number;
};

/**
 * Creates the run. The partial unique index allows one queued or running run
 * per project: a second insert returns null instead of a row.
 */
export async function insertIfNoneOpen(
  run: NewRefresh,
): Promise<KeywordMetricsRefreshProgressRow | null> {
  const [row] = await db
    .insert(keywordMetricsRefreshes)
    .values(run)
    .onConflictDoNothing()
    .returning(PROGRESS_COLUMNS);
  return row ?? null;
}

export async function findById(
  id: number,
): Promise<KeywordMetricsRefreshRow | null> {
  const [row] = await db
    .select()
    .from(keywordMetricsRefreshes)
    .where(eq(keywordMetricsRefreshes.id, id))
    .limit(1);
  return row ?? null;
}

export async function findOpen(
  projectId: number,
): Promise<KeywordMetricsRefreshProgressRow | null> {
  const [row] = await db
    .select(PROGRESS_COLUMNS)
    .from(keywordMetricsRefreshes)
    .where(
      and(
        eq(keywordMetricsRefreshes.projectId, projectId),
        inArray(keywordMetricsRefreshes.status, ["queued", "running"]),
      ),
    )
    .limit(1);
  return row ?? null;
}

/** The open run, else the newest one. */
export async function findCurrent(
  projectId: number,
): Promise<KeywordMetricsRefreshProgressRow | null> {
  const open = await findOpen(projectId);
  if (open) return open;
  const [row] = await db
    .select(PROGRESS_COLUMNS)
    .from(keywordMetricsRefreshes)
    .where(eq(keywordMetricsRefreshes.projectId, projectId))
    .orderBy(desc(keywordMetricsRefreshes.id))
    .limit(1);
  return row ?? null;
}

/**
 * Takes the run for one delivery of the job. The newest delivery owns it; an
 * older one finds its token gone and stops. The claim leaves `next_batch` and
 * `in_flight_batch` alone, so the caller sees a batch an earlier delivery left
 * in flight.
 */
export async function claim(
  id: number,
  token: string,
): Promise<KeywordMetricsRefreshRow | null> {
  const [row] = await db
    .update(keywordMetricsRefreshes)
    .set({
      workerToken: token,
      status: "running",
      startedAt: sql`COALESCE(${keywordMetricsRefreshes.startedAt}, now())`,
      updatedAt: sql`now()`,
    })
    .where(
      and(
        eq(keywordMetricsRefreshes.id, id),
        inArray(keywordMetricsRefreshes.status, ["queued", "running"]),
      ),
    )
    .returning();
  return row ?? null;
}

/** Marks the batch about to be sent. False when another delivery owns the run. */
export async function markInFlight(
  id: number,
  token: string,
  batchIndex: number,
): Promise<boolean> {
  const rows = await db
    .update(keywordMetricsRefreshes)
    .set({ inFlightBatch: batchIndex, updatedAt: sql`now()` })
    .where(
      and(
        eq(keywordMetricsRefreshes.id, id),
        eq(keywordMetricsRefreshes.workerToken, token),
        eq(keywordMetricsRefreshes.status, "running"),
      ),
    )
    .returning({ id: keywordMetricsRefreshes.id });
  return rows.length > 0;
}

/** Records a finished batch (written or failed) and moves on. */
export async function finishBatch(
  id: number,
  token: string,
  progress: { nextBatch: number; doneDelta: number; failedDelta: number; costDelta: number },
): Promise<boolean> {
  const rows = await db
    .update(keywordMetricsRefreshes)
    .set({
      nextBatch: progress.nextBatch,
      inFlightBatch: null,
      done: sql`${keywordMetricsRefreshes.done} + ${progress.doneDelta}`,
      failed: sql`${keywordMetricsRefreshes.failed} + ${progress.failedDelta}`,
      costUsd: sql`${keywordMetricsRefreshes.costUsd} + ${progress.costDelta}`,
      updatedAt: sql`now()`,
    })
    .where(
      and(
        eq(keywordMetricsRefreshes.id, id),
        eq(keywordMetricsRefreshes.workerToken, token),
      ),
    )
    .returning({ id: keywordMetricsRefreshes.id });
  return rows.length > 0;
}

export async function finish(
  id: number,
  token: string | null,
  result: {
    status: "completed" | "failed";
    errorCode: string | null;
    failedDelta?: number;
  },
): Promise<KeywordMetricsRefreshProgressRow | null> {
  const [row] = await db
    .update(keywordMetricsRefreshes)
    .set({
      status: result.status,
      errorCode: result.errorCode,
      inFlightBatch: null,
      // A finished run keeps no plan: nothing reads it again.
      batches: [],
      failed: sql`${keywordMetricsRefreshes.failed} + ${result.failedDelta ?? 0}`,
      finishedAt: sql`now()`,
      updatedAt: sql`now()`,
    })
    .where(
      and(
        eq(keywordMetricsRefreshes.id, id),
        inArray(keywordMetricsRefreshes.status, ["queued", "running"]),
        ...(token ? [eq(keywordMetricsRefreshes.workerToken, token)] : []),
      ),
    )
    .returning(PROGRESS_COLUMNS);
  return row ?? null;
}

/**
 * Closes open runs of a project that no job has touched for `staleMinutes`: a
 * job that died with its queue (flushed Redis, removed job) must not block the
 * project's refreshes for ever. Returns how many were closed.
 */
export async function failStale(
  projectId: number,
  staleMinutes: number,
): Promise<number> {
  const rows = await db
    .update(keywordMetricsRefreshes)
    .set({
      status: "failed",
      errorCode: "abandoned",
      batches: [],
      finishedAt: sql`now()`,
      updatedAt: sql`now()`,
    })
    .where(
      and(
        eq(keywordMetricsRefreshes.projectId, projectId),
        inArray(keywordMetricsRefreshes.status, ["queued", "running"]),
        lt(
          keywordMetricsRefreshes.updatedAt,
          sql`now() - make_interval(mins => ${staleMinutes})`,
        ),
      ),
    )
    .returning({ id: keywordMetricsRefreshes.id });
  return rows.length;
}
