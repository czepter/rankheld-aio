import { and, desc, eq, inArray, like, sql } from "drizzle-orm";

import { db } from "#server/db";
import { backlinkArchiveRuns } from "#server/db/schema.postgres";
import type { BacklinkArchiveRunState } from "~~/shared/types/backlinks";

export type BacklinkArchiveRunRow = typeof backlinkArchiveRuns.$inferSelect;

/**
 * Takes the day's claim for a project. True when this caller holds it now: no
 * row existed, or the row records a run that sent nothing (`skipped_*`), which
 * a later run of the day may replace. False when a run of the day already
 * started, finished or failed: it may have been billed, so nothing is sent.
 */
export async function claim(projectId: number, day: string): Promise<boolean> {
  const rows = await db
    .insert(backlinkArchiveRuns)
    .values({ projectId, day, state: "started" })
    .onConflictDoUpdate({
      target: [backlinkArchiveRuns.projectId, backlinkArchiveRuns.day],
      set: { state: "started", code: null, updatedAt: sql`now()` },
      setWhere: like(backlinkArchiveRuns.state, "skipped\\_%"),
    })
    .returning({ id: backlinkArchiveRuns.id });
  return rows.length > 0;
}

/** Records how a claimed run ended. */
export async function finish(
  projectId: number,
  day: string,
  state: Exclude<BacklinkArchiveRunState, "started">,
  code: string | null,
): Promise<void> {
  await db
    .update(backlinkArchiveRuns)
    .set({ state, code, updatedAt: sql`now()` })
    .where(
      and(
        eq(backlinkArchiveRuns.projectId, projectId),
        eq(backlinkArchiveRuns.day, day),
      ),
    );
}

/** The newest run of a project. */
export async function findLatest(
  projectId: number,
): Promise<BacklinkArchiveRunRow | null> {
  const [row] = await db
    .select()
    .from(backlinkArchiveRuns)
    .where(eq(backlinkArchiveRuns.projectId, projectId))
    .orderBy(desc(backlinkArchiveRuns.day))
    .limit(1);
  return row ?? null;
}

/** Projects with a run of this day that blocks another one (it may have been billed). */
export async function listBlockedProjectIds(
  projectIds: readonly number[],
  day: string,
): Promise<Set<number>> {
  if (projectIds.length === 0) return new Set();
  const rows = await db
    .select({ projectId: backlinkArchiveRuns.projectId })
    .from(backlinkArchiveRuns)
    .where(
      and(
        inArray(backlinkArchiveRuns.projectId, [...projectIds]),
        eq(backlinkArchiveRuns.day, day),
        inArray(backlinkArchiveRuns.state, ["started", "done", "failed"]),
      ),
    );
  return new Set(rows.map((row) => row.projectId));
}
