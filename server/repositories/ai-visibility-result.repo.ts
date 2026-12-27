import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  lt,
  sql,
} from "drizzle-orm";

import { db } from "#server/db";
import {
  aiVisibilityQuestions,
  aiVisibilityQuestionVersions,
  aiVisibilityResults,
  aiVisibilityRuns,
} from "#server/db/schema.postgres";

export type AiVisibilityResultRow = typeof aiVisibilityResults.$inferSelect;
export type NewAiVisibilityResultRow = typeof aiVisibilityResults.$inferInsert;

/** Rows that exist already (same run, question version and engine) are left out. */
export async function insertNew(
  values: NewAiVisibilityResultRow[],
): Promise<AiVisibilityResultRow[]> {
  if (values.length === 0) return [];
  return db
    .insert(aiVisibilityResults)
    .values(values)
    .onConflictDoNothing({
      target: [
        aiVisibilityResults.runId,
        aiVisibilityResults.questionVersionId,
        aiVisibilityResults.engine,
      ],
    })
    .returning();
}

export async function setTaskId(
  id: number,
  providerTaskId: string,
): Promise<void> {
  await db
    .update(aiVisibilityResults)
    .set({ providerTaskId })
    .where(eq(aiVisibilityResults.id, id));
}

/**
 * Binds a recovered provider task id to a pending row that has none yet.
 * False when another sweep or the post response already bound or closed it.
 */
export async function bindProviderTaskId(
  id: number,
  providerTaskId: string,
): Promise<boolean> {
  const rows = await db
    .update(aiVisibilityResults)
    .set({ providerTaskId })
    .where(
      and(
        eq(aiVisibilityResults.id, id),
        isNull(aiVisibilityResults.providerTaskId),
        eq(aiVisibilityResults.state, "pending"),
      ),
    )
    .returning({ id: aiVisibilityResults.id });
  return rows.length > 0;
}

/**
 * Ends a pending result. False when it was final already, so two imports of one
 * answer write once.
 */
export async function claim(
  id: number,
  values: Pick<
    NewAiVisibilityResultRow,
    | "state"
    | "mentioned"
    | "linked"
    | "answerText"
    | "sources"
    | "failureCode"
    | "costUsd"
    | "checkedAt"
  >,
): Promise<boolean> {
  const rows = await db
    .update(aiVisibilityResults)
    .set(values)
    .where(
      and(
        eq(aiVisibilityResults.id, id),
        eq(aiVisibilityResults.state, "pending"),
      ),
    )
    .returning({ id: aiVisibilityResults.id });
  return rows.length > 0;
}

/** Fails the pending rows among `ids` that have no task to wait for. */
export async function failUnposted(
  ids: number[],
  failureCode: string,
  now: Date,
): Promise<void> {
  if (ids.length === 0) return;
  await db
    .update(aiVisibilityResults)
    .set({ state: "failed", failureCode, checkedAt: now })
    .where(
      and(
        inArray(aiVisibilityResults.id, ids),
        eq(aiVisibilityResults.state, "pending"),
        sql`${aiVisibilityResults.providerTaskId} is null`,
      ),
    );
}

export async function failPendingPostedBefore(
  before: Date,
  failureCode: string,
  now: Date,
): Promise<number> {
  const rows = await db
    .update(aiVisibilityResults)
    .set({ state: "failed", failureCode, checkedAt: now })
    .where(
      and(
        eq(aiVisibilityResults.state, "pending"),
        lt(aiVisibilityResults.postedAt, before),
      ),
    )
    .returning({ id: aiVisibilityResults.id });
  return rows.length;
}

/**
 * Whether any result is still pending, including rows whose `provider_task_id`
 * is null (so the sweep still times out unposted rows after 24h).
 */
export async function hasPending(): Promise<boolean> {
  const [row] = await db
    .select({ id: aiVisibilityResults.id })
    .from(aiVisibilityResults)
    .where(eq(aiVisibilityResults.state, "pending"))
    .limit(1);
  return row !== undefined;
}

export async function listAwaiting(postedBefore: Date, limit: number) {
  return db
    .select()
    .from(aiVisibilityResults)
    .where(
      and(
        eq(aiVisibilityResults.state, "pending"),
        isNotNull(aiVisibilityResults.providerTaskId),
        lt(aiVisibilityResults.postedAt, postedBefore),
      ),
    )
    .orderBy(asc(aiVisibilityResults.postedAt))
    .limit(limit);
}

/** Pending rows whose `task_post` response never returned a provider task id. */
export async function listPendingUnconfirmed(
  postedBefore: Date,
  limit: number,
): Promise<AiVisibilityResultRow[]> {
  return db
    .select()
    .from(aiVisibilityResults)
    .where(
      and(
        eq(aiVisibilityResults.state, "pending"),
        isNull(aiVisibilityResults.providerTaskId),
        lt(aiVisibilityResults.postedAt, postedBefore),
      ),
    )
    .orderBy(asc(aiVisibilityResults.postedAt))
    .limit(limit);
}

const listColumns = {
  questionCuid: aiVisibilityQuestions.cuid,
  questionId: aiVisibilityQuestions.id,
  questionState: aiVisibilityQuestions.state,
  versionId: aiVisibilityQuestionVersions.id,
  questionText: aiVisibilityQuestionVersions.text,
  engine: aiVisibilityResults.engine,
  periodStart: aiVisibilityRuns.periodStart,
  runCreatedAt: aiVisibilityRuns.createdAt,
  state: aiVisibilityResults.state,
  mentioned: aiVisibilityResults.mentioned,
  linked: aiVisibilityResults.linked,
  failureCode: aiVisibilityResults.failureCode,
  postedAt: aiVisibilityResults.postedAt,
  checkedAt: aiVisibilityResults.checkedAt,
};

/**
 * The newest result of every question and engine, paused questions included:
 * they keep showing their last state.
 */
export async function listLatest(projectId: number) {
  return db
    .selectDistinctOn(
      [aiVisibilityQuestions.id, aiVisibilityResults.engine],
      listColumns,
    )
    .from(aiVisibilityResults)
    .innerJoin(
      aiVisibilityRuns,
      eq(aiVisibilityRuns.id, aiVisibilityResults.runId),
    )
    .innerJoin(
      aiVisibilityQuestionVersions,
      eq(
        aiVisibilityQuestionVersions.id,
        aiVisibilityResults.questionVersionId,
      ),
    )
    .innerJoin(
      aiVisibilityQuestions,
      eq(aiVisibilityQuestions.id, aiVisibilityQuestionVersions.questionId),
    )
    .where(eq(aiVisibilityResults.projectId, projectId))
    .orderBy(
      asc(aiVisibilityQuestions.id),
      asc(aiVisibilityResults.engine),
      desc(aiVisibilityRuns.periodStart),
      desc(aiVisibilityResults.id),
    );
}

/** Every result of every version of one question, newest week first. */
export async function listByQuestion(projectId: number, questionId: number) {
  return db
    .select({
      ...listColumns,
      answerText: aiVisibilityResults.answerText,
      sources: aiVisibilityResults.sources,
    })
    .from(aiVisibilityResults)
    .innerJoin(
      aiVisibilityRuns,
      eq(aiVisibilityRuns.id, aiVisibilityResults.runId),
    )
    .innerJoin(
      aiVisibilityQuestionVersions,
      eq(
        aiVisibilityQuestionVersions.id,
        aiVisibilityResults.questionVersionId,
      ),
    )
    .innerJoin(
      aiVisibilityQuestions,
      eq(aiVisibilityQuestions.id, aiVisibilityQuestionVersions.questionId),
    )
    .where(
      and(
        eq(aiVisibilityResults.projectId, projectId),
        eq(aiVisibilityQuestions.id, questionId),
      ),
    )
    .orderBy(
      desc(aiVisibilityRuns.periodStart),
      asc(aiVisibilityResults.engine),
      desc(aiVisibilityResults.id),
    );
}
