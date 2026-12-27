import { and, desc, eq, lt, or, sql } from "drizzle-orm";

import { db } from "#server/db";
import {
  aiVisibilityResults,
  aiVisibilityRuns,
} from "#server/db/schema.postgres";

export type AiVisibilityRunRow = typeof aiVisibilityRuns.$inferSelect;

const hasNoResults = sql`not exists (select 1 from ${aiVisibilityResults}
  where ${aiVisibilityResults.runId} = ${aiVisibilityRuns.id})`;

/**
 * The rows `claim` may take over: a running run (its job ended early) or a
 * skipped one that never asked anything.
 */
const claimable = or(
  eq(aiVisibilityRuns.state, "running"),
  and(eq(aiVisibilityRuns.state, "skipped"), hasNoResults),
)!;

/**
 * Claims the week of a project: inserts its run, takes over a skipped one that
 * never asked anything (nothing was paid), or resumes a running one whose job
 * ended early. Resuming is safe: result rows are unique per run, question
 * version and engine, so only the rows still missing are posted. Null when the
 * week is done or was skipped after asking.
 */
export async function claim(values: {
  projectId: number;
  periodStart: string;
  trigger: "weekly" | "initial";
  /**
   * When the run takes place, the time `periodStart` was taken from: the day
   * shown for the run then always lies in its week, also around midnight.
   */
  createdAt: Date;
}): Promise<AiVisibilityRunRow | null> {
  const [row] = await db
    .insert(aiVisibilityRuns)
    .values(values)
    .onConflictDoUpdate({
      target: [aiVisibilityRuns.projectId, aiVisibilityRuns.periodStart],
      set: {
        state: "running",
        skipReason: null,
        createdAt: values.createdAt,
        finishedAt: null,
      },
      setWhere: claimable,
    })
    .returning();
  return row ?? null;
}

/**
 * Whether claiming the week now would start a run that asks questions: there
 * is no run yet, or `claim` would take over one that has no result (RANKH-141).
 * A running run with results is resumed by `claim`, but it only posts rows that
 * are still missing, so it is not a new run.
 */
export async function wouldStartRun(
  projectId: number,
  periodStart: string,
): Promise<boolean> {
  const [row] = await db
    .select({ startsNow: sql<boolean>`${claimable} and ${hasNoResults}` })
    .from(aiVisibilityRuns)
    .where(
      and(
        eq(aiVisibilityRuns.projectId, projectId),
        eq(aiVisibilityRuns.periodStart, periodStart),
      ),
    );
  return row ? row.startsNow : true;
}

/** Only a run that asked nothing is skipped; one with results is closed by the sweep. */
export async function markSkipped(id: number, reason: string): Promise<void> {
  await db
    .update(aiVisibilityRuns)
    .set({ state: "skipped", skipReason: reason, finishedAt: new Date() })
    .where(and(eq(aiVisibilityRuns.id, id), hasNoResults));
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

/** Whether any run is still open and needs the sweep to close it once done. */
export async function hasRunning(): Promise<boolean> {
  const [row] = await db
    .select({ id: aiVisibilityRuns.id })
    .from(aiVisibilityRuns)
    .where(eq(aiVisibilityRuns.state, "running"))
    .limit(1);
  return row !== undefined;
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
