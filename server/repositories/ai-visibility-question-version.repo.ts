import { and, asc, eq } from "drizzle-orm";

import { db } from "#server/db";
import { aiVisibilityQuestionVersions } from "#server/db/schema.postgres";

export async function insert(values: {
  questionId: number;
  projectId: number;
  text: string;
}): Promise<void> {
  await db.insert(aiVisibilityQuestionVersions).values(values);
}

export async function listByQuestion(projectId: number, questionId: number) {
  return db
    .select()
    .from(aiVisibilityQuestionVersions)
    .where(
      and(
        eq(aiVisibilityQuestionVersions.projectId, projectId),
        eq(aiVisibilityQuestionVersions.questionId, questionId),
      ),
    )
    .orderBy(asc(aiVisibilityQuestionVersions.id));
}
