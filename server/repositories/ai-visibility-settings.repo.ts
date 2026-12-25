import { and, eq, isNotNull, sql } from "drizzle-orm";

import { db } from "#server/db";
import {
  aiVisibilityQuestions,
  aiVisibilitySettings,
  projects,
} from "#server/db/schema.postgres";

export type AiVisibilitySettingsRow = typeof aiVisibilitySettings.$inferSelect;

export async function findByProject(
  projectId: number,
): Promise<AiVisibilitySettingsRow | undefined> {
  const [row] = await db
    .select()
    .from(aiVisibilitySettings)
    .where(eq(aiVisibilitySettings.projectId, projectId));
  return row;
}

export async function upsert(
  values: typeof aiVisibilitySettings.$inferInsert,
): Promise<AiVisibilitySettingsRow> {
  const { projectId: _projectId, ...changes } = values;
  const [row] = await db
    .insert(aiVisibilitySettings)
    .values(values)
    .onConflictDoUpdate({
      target: aiVisibilitySettings.projectId,
      set: { ...changes, updatedAt: new Date() },
    })
    .returning();
  return row!;
}

/** A new cost confirmation of a switched-on project; nothing else changes. */
export async function confirmCost(
  projectId: number,
  confirmation: {
    costConfirmedAt: Date;
    costConfirmedBy: string;
    costConfirmedEngines: string[];
  },
): Promise<AiVisibilitySettingsRow> {
  const [row] = await db
    .update(aiVisibilitySettings)
    .set({ ...confirmation, updatedAt: new Date() })
    .where(eq(aiVisibilitySettings.projectId, projectId))
    .returning();
  return row!;
}

/** Projects the weekly run is for: switched on, confirmed, with a question. */
export async function listRunnable(): Promise<
  { id: number; cuid: string; userId: string }[]
> {
  return db
    .select({ id: projects.id, cuid: projects.cuid, userId: projects.userId })
    .from(aiVisibilitySettings)
    .innerJoin(projects, eq(projects.id, aiVisibilitySettings.projectId))
    .where(
      and(
        eq(aiVisibilitySettings.enabled, true),
        isNotNull(aiVisibilitySettings.costConfirmedAt),
        sql`exists (select 1 from ${aiVisibilityQuestions}
          where ${aiVisibilityQuestions.projectId} = ${projects.id}
            and ${aiVisibilityQuestions.state} = 'active')`,
      ),
    )
    .orderBy(projects.id);
}
