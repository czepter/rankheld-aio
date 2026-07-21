import { and, eq } from "drizzle-orm";

import { db } from "#server/db";
import { trackedKeywordGroupRules, trackedKeywordGroups } from "#server/db/schema.postgres";
import { resolveOwnedProject } from "#server/utils/keyword-groups";
import { keywordGroupBodySchema, normalizeKeywordGroupRules } from "#server/utils/keyword-group-rule-input";

export default defineEventHandler(async (event) => {
  const { project } = await resolveOwnedProject(event);
  const groupId = getRouterParam(event, "groupId") as string;

  const [group] = await db
    .select({ id: trackedKeywordGroups.id })
    .from(trackedKeywordGroups)
    .where(and(eq(trackedKeywordGroups.cuid, groupId), eq(trackedKeywordGroups.projectId, project.id)))
    .limit(1);
  if (!group) throw createError({ statusCode: 404 });

  const body = await readValidatedBody(event, keywordGroupBodySchema.safeParse);
  if (!body.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid body", data: body.error.flatten() });
  }
  const rules = normalizeKeywordGroupRules(body.data.rules);
  if (rules.length === 0) {
    throw createError({ statusCode: 400, statusMessage: "At least one valid rule is required" });
  }

  try {
    await db.update(trackedKeywordGroups).set({ name: body.data.name }).where(eq(trackedKeywordGroups.id, group.id));
  } catch (error) {
    const code = (error as { code?: string } | null)?.code;
    if (code === "23505") throw createError({ statusCode: 409, statusMessage: "Gruppenname bereits vergeben" });
    throw error;
  }
  await db.delete(trackedKeywordGroupRules).where(eq(trackedKeywordGroupRules.groupId, group.id));
  await db
    .insert(trackedKeywordGroupRules)
    .values(rules.map((rule) => ({ groupId: group.id, mode: rule.mode, term: rule.term, normalizedTerm: rule.normalizedTerm })))
    .onConflictDoNothing();

  return { ok: true };
});
