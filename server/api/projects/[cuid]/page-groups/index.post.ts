import { db } from "#server/db";
import { pageGroupRules, pageGroups } from "#server/db/schema.postgres";
import { resolveOwnedProject } from "#server/utils/keyword-groups";
import {
  buildPageGroupDetail,
  fetchCanonicalPageGroupMetricRows,
  findMatchingPageGroupPages,
  loadPageGroupByCuid,
} from "#server/utils/page-groups";
import {
  normalizePageGroupRules,
  pageGroupBodySchema,
} from "#server/utils/page-group-rule-input";
import { getProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import type { PageGroupMutationResponse } from "~~/shared/types/page-groups";

const groupDb = db as any;

export default defineEventHandler(
  async (event): Promise<PageGroupMutationResponse> => {
    const { project } = await resolveOwnedProject(event);
    const filters = getProjectPerformanceRequestFilters(event);
    const body = await readValidatedBody(event, pageGroupBodySchema.safeParse);
    if (!body.success) {
      throw createError({
        statusCode: 400,
        statusMessage: "Invalid body",
        data: body.error.flatten(),
      });
    }

    const rules = normalizePageGroupRules(body.data.rules);
    if (rules.length === 0) {
      throw createError({
        statusCode: 400,
        statusMessage: "At least one valid rule is required",
      });
    }

    let inserted: { id: number; cuid: string } | undefined;
    try {
      const rows = await groupDb
        .insert(pageGroups)
        .values({
          projectId: project.id,
          name: body.data.name,
          updatedAt: new Date(),
        })
        .returning({ id: pageGroups.id, cuid: pageGroups.cuid });
      inserted = rows[0];
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw createError({
          statusCode: 409,
          statusMessage: "Gruppenname bereits vergeben",
        });
      }
      throw error;
    }
    if (!inserted) throw createError({ statusCode: 500 });

    await groupDb
      .insert(pageGroupRules)
      .values(
        rules.map((rule) => ({
          groupId: inserted!.id,
          field: rule.field,
          mode: rule.mode,
          term: rule.term,
          normalizedTerm: rule.normalizedTerm,
          updatedAt: new Date(),
        })),
      )
      .onConflictDoNothing();

    const group = await loadPageGroupByCuid(project.id, inserted.cuid);
    if (!group) throw createError({ statusCode: 500 });

    const pages = await fetchCanonicalPageGroupMetricRows({
      projectId: project.id,
      filters,
    });
    const { matched, capped } = findMatchingPageGroupPages(group, pages);

    return { group: buildPageGroupDetail({ group, matched, capped }) };
  },
);

function isUniqueViolation(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code;
  return code === "23505" || /unique/i.test(String((error as Error)?.message));
}
