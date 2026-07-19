import { db } from "#server/db";
import { trackedKeywordGroupRules, trackedKeywordGroups } from "#server/db/schema.postgres";
import { resolveOwnedProject } from "#server/utils/keyword-groups";
import { keywordGroupBodySchema, normalizeKeywordGroupRules } from "#server/utils/keyword-group-rule-input";

export default defineEventHandler(async (event) => {
  const { project } = await resolveOwnedProject(event);

  const body = await readValidatedBody(event, keywordGroupBodySchema.safeParse);
  if (!body.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid body", data: body.error.flatten() });
  }

  const rules = normalizeKeywordGroupRules(body.data.rules);
  if (rules.length === 0) {
    throw createError({ statusCode: 400, statusMessage: "At least one valid rule is required" });
  }

  let inserted: { id: number; cuid: string; name: string } | undefined;
  try {
    const rows = await db
      .insert(trackedKeywordGroups)
      .values({ projectId: project.id, name: body.data.name })
      .returning({ id: trackedKeywordGroups.id, cuid: trackedKeywordGroups.cuid, name: trackedKeywordGroups.name });
    inserted = rows[0];
  } catch (error) {
    const code = (error as { code?: string } | null)?.code;
    if (code === "23505") throw createError({ statusCode: 409, statusMessage: "Gruppenname bereits vergeben" });
    throw error;
  }
  if (!inserted) throw createError({ statusCode: 500 });

  await db
    .insert(trackedKeywordGroupRules)
    .values(rules.map((rule) => ({ groupId: inserted!.id, mode: rule.mode, term: rule.term, normalizedTerm: rule.normalizedTerm })))
    .onConflictDoNothing();

  return { id: inserted.cuid, name: inserted.name };
});
