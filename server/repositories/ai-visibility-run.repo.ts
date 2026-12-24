import { and, desc, eq, lt, sql } from "drizzle-orm";

import { db } from "#server/db";
import {
  aiVisibilityResults,
  aiVisibilityRuns,
} from "#server/db/schema.postgres";

export type AiVisibilityRunRow = typeof aiVisibilityRuns.$inferSelect;

const hasNoResults = sql`not exists (select 1 from ${aiVisibilityResults}
  where ${aiVisibilityResults.runId} = ${aiVisibilityRuns.id})`;

/**
 * Claims the week of a project: inserts its run, or takes over a skipped one
 * that never asked anything (nothing was paid). Null when the week is taken.
 */
export async function claim(values: {
  projectId: number;
  periodStart: string;
  trigger: "weekly" | "initial";
}): Promise<AiVisibilityRunRow | null> {
  const [row] = await db
    .insert(aiVisibilityRuns)
    .values(values)
    .onConflictDoUpdate({
      target: [aiVisibilityRuns.projectId, aiVisibilityRuns.periodStart],
      set: {
        state: "running",
        trigger: values.trigger,
        skipReason: null,
        createdAt: new Date(),
        finishedAt: null,
      },
      setWhere: sql`${aiVisibilityRuns.state} = 'skipped' and ${hasNoResults}`,
    })
    .returning();
  return row ?? null;
}

export async function markSkipped(id: number, reason: string): Promise<void> {
  await db
    .update(aiVisibilityRuns)
    .set({ state: "skipped", skipReason: reason, finishedAt: new Date() })
    .where(eq(aiVisibilityRuns.id, id));
}

const noPending = sql`not exists (select 1 from ${aiVisibilityResults}
  where ${aiVisibilityResults.runId} = ${aiVisibilityRuns.id}
    and ${aiVisibilityResults.state} = 'pending')`;

export async function markDoneIfComplete(id: number): Promise<void> {
  await db
    .update(aiVisibilityRuns)
    .set({ state: "done", finishedAt: new Date() })
    .where(
      and(
        eq(aiVisibilityRuns.id, id),
        eq(aiVisibilityRuns.state, "running"),
        noPending,
      ),
    );
}

/** Closes every running run started before `before` with nothing pending. */
export async function closeCompleted(before: Date): Promise<number> {
  const rows = await db
    .update(aiVisibilityRuns)
    .set({ state: "done", finishedAt: new Date() })
    .where(
      and(
        eq(aiVisibilityRuns.state, "running"),
        lt(aiVisibilityRuns.createdAt, before),
        noPending,
      ),
    )
    .returning({ id: aiVisibilityRuns.id });
  return rows.length;
}

export async function findLatest(
  projectId: number,
): Promise<AiVisibilityRunRow | undefined> {
  const [row] = await db
    .select()
    .from(aiVisibilityRuns)
    .where(eq(aiVisibilityRuns.projectId, projectId))
    .orderBy(desc(aiVisibilityRuns.periodStart))
    .limit(1);
  return row;
}
