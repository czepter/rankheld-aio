import { and, asc, count, eq, sql } from "drizzle-orm";

import { db } from "#server/db";
import {
  aiVisibilityQuestions,
  aiVisibilityQuestionVersions,
} from "#server/db/schema.postgres";

export type AiVisibilityQuestionRow = typeof aiVisibilityQuestions.$inferSelect;

export type QuestionWithText = AiVisibilityQuestionRow & {
  versionId: number;
  text: string;
};

/**
 * Takes the project's question lock for the rest of the transaction, so that
 * counting the active questions and adding one cannot interleave. Call it
 * inside `inTransaction`.
 */
export async function lockProject(projectId: number): Promise<void> {
  await db.execute(
    sql`select pg_advisory_xact_lock(hashtext(${`ai-visibility-questions:${projectId}`}))`,
  );
}

export async function countActive(projectId: number): Promise<number> {
  const [row] = await db
    .select({ count: count() })
    .from(aiVisibilityQuestions)
    .where(
      and(
        eq(aiVisibilityQuestions.projectId, projectId),
        eq(aiVisibilityQuestions.state, "active"),
      ),
    );
  return row?.count ?? 0;
}

export async function insert(
  projectId: number,
): Promise<AiVisibilityQuestionRow> {
  const [row] = await db
    .insert(aiVisibilityQuestions)
    .values({ projectId })
    .returning();
  return row!;
}

export async function findByCuid(
  projectId: number,
  cuid: string,
): Promise<AiVisibilityQuestionRow | undefined> {
  const [row] = await db
    .select()
    .from(aiVisibilityQuestions)
    .where(
      and(
        eq(aiVisibilityQuestions.projectId, projectId),
        eq(aiVisibilityQuestions.cuid, cuid),
      ),
    );
  return row;
}

/** Every question of a project with its current (newest) text, oldest first. */
export async function listWithText(
  projectId: number,
  filter: { state?: "active"; cuid?: string } = {},
): Promise<QuestionWithText[]> {
  const rows = await db
    .selectDistinctOn([aiVisibilityQuestions.id], {
      id: aiVisibilityQuestions.id,
      cuid: aiVisibilityQuestions.cuid,
      projectId: aiVisibilityQuestions.projectId,
      state: aiVisibilityQuestions.state,
      createdAt: aiVisibilityQuestions.createdAt,
      updatedAt: aiVisibilityQuestions.updatedAt,
      versionId: aiVisibilityQuestionVersions.id,
      text: aiVisibilityQuestionVersions.text,
    })
    .from(aiVisibilityQuestions)
    .innerJoin(
      aiVisibilityQuestionVersions,
      eq(aiVisibilityQuestionVersions.questionId, aiVisibilityQuestions.id),
    )
    .where(
      and(
        eq(aiVisibilityQuestions.projectId, projectId),
        filter.state
          ? eq(aiVisibilityQuestions.state, filter.state)
          : undefined,
        filter.cuid ? eq(aiVisibilityQuestions.cuid, filter.cuid) : undefined,
      ),
    )
    .orderBy(
      asc(aiVisibilityQuestions.id),
      sql`${aiVisibilityQuestionVersions.id} desc`,
    );
  return rows;
}

export async function update(
  projectId: number,
  id: number,
  changes: { state?: "active" | "paused" },
): Promise<void> {
  await db
    .update(aiVisibilityQuestions)
    .set({ ...changes, updatedAt: new Date() })
    .where(
      and(
        eq(aiVisibilityQuestions.projectId, projectId),
        eq(aiVisibilityQuestions.id, id),
      ),
    );
}

/** Deletes the question; versions and results go with it. */
export async function remove(
  projectId: number,
  cuid: string,
): Promise<boolean> {
  const rows = await db
    .delete(aiVisibilityQuestions)
    .where(
      and(
        eq(aiVisibilityQuestions.projectId, projectId),
        eq(aiVisibilityQuestions.cuid, cuid),
      ),
    )
    .returning({ id: aiVisibilityQuestions.id });
  return rows.length > 0;
}
