import { z } from "zod";

import { db } from "#server/db";
import { keywordGroupRules, keywordGroups } from "#server/db/schema.postgres";
import {
  buildKeywordGroupDetail,
  fetchKeywordGroupQueryMetrics,
  loadKeywordGroupByCuid,
  loadKeywordQueryCandidates,
  loadProjectPropertyIds,
  matchGroupQueries,
  resolveOwnedProject,
} from "#server/utils/keyword-groups";
import { getProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import { normalizeKeywordGroupRules } from "#server/utils/keyword-group-rule-input";
import { keywordGroupBodySchema } from "#server/utils/keyword-group-rule-input";
import type { KeywordGroupMutationResponse } from "~~/shared/types/keyword-groups";

const groupDb = db as any;

export default defineEventHandler(
  async (event): Promise<KeywordGroupMutationResponse> => {
    const { project } = await resolveOwnedProject(event);
    const filters = getProjectPerformanceRequestFilters(event);

    const body = await readValidatedBody(event, keywordGroupBodySchema.safeParse);
    if (!body.success) {
      throw createError({
        statusCode: 400,
        statusMessage: "Invalid body",
        data: body.error.flatten(),
      });
    }

    const rules = normalizeKeywordGroupRules(body.data.rules);
    if (rules.length === 0) {
      throw createError({
        statusCode: 400,
        statusMessage: "At least one valid rule is required",
      });
    }

    let inserted: { id: number; cuid: string; name: string } | undefined;
    try {
      const rows = await groupDb
        .insert(keywordGroups)
        .values({
          projectId: project.id,
          name: body.data.name,
          updatedAt: new Date(),
        })
        .returning({
          id: keywordGroups.id,
          cuid: keywordGroups.cuid,
          name: keywordGroups.name,
        });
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
      .insert(keywordGroupRules)
      .values(
        rules.map((rule) => ({
          groupId: inserted!.id,
          mode: rule.mode,
          term: rule.term,
          normalizedTerm: rule.normalizedTerm,
          updatedAt: new Date(),
        })),
      )
      .onConflictDoNothing();

    const group = await loadKeywordGroupByCuid(project.id, inserted.cuid);
    if (!group) throw createError({ statusCode: 500 });

    const [candidates, propertyIds] = await Promise.all([
      loadKeywordQueryCandidates(project.id),
      loadProjectPropertyIds(project.id),
    ]);
    const { matched, capped } = matchGroupQueries(group, candidates);
    const metricsByQuery = await fetchKeywordGroupQueryMetrics({
      propertyIds,
      filters,
      queries: matched.map((candidate) => candidate.query),
    });

    return {
      group: buildKeywordGroupDetail({ group, matched, capped, metricsByQuery }),
    };
  },
);

function isUniqueViolation(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code;
  return code === "23505" || /unique/i.test(String((error as Error)?.message));
}
