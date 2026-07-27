import * as keywordGroupRepo from "#server/repositories/keyword-group.repo";
import {
  buildKeywordGroupDetail,
  fetchKeywordGroupQueryMetrics,
  loadKeywordGroupByCuid,
  loadKeywordQueryCandidates,
  loadProjectPropertyIds,
  matchGroupQueries,
  type KeywordGroupRecord,
} from "#server/services/groups/keyword-group-shared";
import { ServiceError } from "#server/services/errors";
import { requireOwnedProject } from "#server/services/projects/ownership";
import { normalizeKeywordGroupRules } from "#server/utils/keyword-group-rule-input";
import type { ProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import type {
  KeywordGroupDetail,
  KeywordGroupRuleInput,
} from "~~/shared/types/keyword-groups";

/**
 * Write paths relocated from server/api/projects/[cuid]/groups/index.post.ts
 * and [groupId].put.ts / [groupId].delete.ts (Task 4 of the sub-project 4
 * plan), with database calls routed through
 * server/repositories/keyword-group.repo.ts.
 *
 * Both writes stay NOT transactional, matching the frozen characterization:
 * create is INSERT group, then INSERT rules (a crash between the two leaves a
 * group with zero rules); update is UPDATE name, DELETE all rules, INSERT the
 * new rule set (a crash after the DELETE but before the INSERT leaves the
 * group with zero rules). Do not wrap either in a transaction.
 *
 * `isUniqueViolation` below is preserved as dead code on purpose: under this
 * drizzle-orm version a unique-constraint violation on insert/update arrives
 * as a `DrizzleQueryError` whose own `.code` is undefined (the real `23505`
 * is on `error.cause.code`) and whose own `.message` never contains "unique",
 * so both of its checks miss and the raw error propagates uncaught instead of
 * a 409. This is frozen by the characterization tests — do not fix it here.
 */

export type KeywordGroupWriteInput = {
  name: string;
  rules: ReadonlyArray<KeywordGroupRuleInput>;
};

function isUniqueViolation(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code;
  return code === "23505" || /unique/i.test(String((error as Error)?.message));
}

async function loadDetailForGroup(
  projectId: number,
  groupCuid: string,
  filters: ProjectPerformanceRequestFilters,
  now: Date,
): Promise<KeywordGroupDetail> {
  const group = await loadKeywordGroupByCuid(projectId, groupCuid);
  if (!group) {
    throw new ServiceError(500, "Keyword group not found after write");
  }

  const [candidates, propertyIds] = await Promise.all([
    loadKeywordQueryCandidates(projectId),
    loadProjectPropertyIds(projectId),
  ]);
  const { matched, capped } = matchGroupQueries(group, candidates);
  const metricsByQuery = await fetchKeywordGroupQueryMetrics({
    propertyIds,
    filters,
    queries: matched.map((candidate) => candidate.query),
    now,
  });

  return buildKeywordGroupDetail({ group, matched, capped, metricsByQuery });
}

/**
 * Resolves and authorizes a keyword group ahead of a write, throwing a 404
 * (`ServiceError`) if the project isn't owned by `userId` or the group
 * doesn't exist within it. Adapters call this BEFORE validating the request
 * body so an invalid body against a nonexistent/foreign group still resolves
 * to 404, matching the pre-service-extraction ordering.
 */
export async function resolveKeywordGroup(
  userId: string,
  projectCuid: string,
  groupCuid: string,
): Promise<KeywordGroupRecord> {
  const project = await requireOwnedProject(userId, projectCuid);
  const existing = await loadKeywordGroupByCuid(project.id, groupCuid);
  if (!existing) throw new ServiceError(404, "Keyword group not found");
  return existing;
}

/** POST /api/projects/[cuid]/groups. */
export async function createKeywordGroup(
  userId: string,
  projectCuid: string,
  input: KeywordGroupWriteInput,
  filters: ProjectPerformanceRequestFilters,
  now: Date = new Date(),
): Promise<KeywordGroupDetail> {
  const project = await requireOwnedProject(userId, projectCuid);

  const rules = normalizeKeywordGroupRules(input.rules);
  if (rules.length === 0) {
    throw new ServiceError(400, "At least one valid rule is required");
  }

  let inserted: { id: number; cuid: string; name: string };
  try {
    inserted = await keywordGroupRepo.insertGroup({
      projectId: project.id,
      name: input.name,
      updatedAt: now,
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ServiceError(409, "Gruppenname bereits vergeben");
    }
    throw error;
  }

  await keywordGroupRepo.insertRulesIgnoringDuplicates(
    rules.map((rule) => ({
      groupId: inserted.id,
      mode: rule.mode,
      term: rule.term,
      normalizedTerm: rule.normalizedTerm,
      updatedAt: now,
    })),
  );

  return loadDetailForGroup(project.id, inserted.cuid, filters, now);
}

/** PUT /api/projects/[cuid]/groups/[groupId]. */
export async function updateKeywordGroup(
  userId: string,
  projectCuid: string,
  groupCuid: string,
  input: KeywordGroupWriteInput,
  filters: ProjectPerformanceRequestFilters,
  now: Date = new Date(),
): Promise<KeywordGroupDetail> {
  const project = await requireOwnedProject(userId, projectCuid);

  const existing = await loadKeywordGroupByCuid(project.id, groupCuid);
  if (!existing) throw new ServiceError(404, "Keyword group not found");

  const rules = normalizeKeywordGroupRules(input.rules);
  if (rules.length === 0) {
    throw new ServiceError(400, "At least one valid rule is required");
  }

  // Rename first so a name clash aborts before we touch the rules.
  try {
    await keywordGroupRepo.updateGroupName(existing.id, input.name, now);
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ServiceError(409, "Gruppenname bereits vergeben");
    }
    throw error;
  }

  await keywordGroupRepo.deleteRulesByGroupId(existing.id);
  await keywordGroupRepo.insertRulesIgnoringDuplicates(
    rules.map((rule) => ({
      groupId: existing.id,
      mode: rule.mode,
      term: rule.term,
      normalizedTerm: rule.normalizedTerm,
      updatedAt: now,
    })),
  );

  return loadDetailForGroup(project.id, groupCuid, filters, now);
}

/** DELETE /api/projects/[cuid]/groups/[groupId]. */
export async function deleteKeywordGroup(
  userId: string,
  projectCuid: string,
  groupCuid: string,
): Promise<void> {
  const project = await requireOwnedProject(userId, projectCuid);

  const existing = await loadKeywordGroupByCuid(project.id, groupCuid);
  if (!existing) throw new ServiceError(404, "Keyword group not found");

  // FK ON DELETE cascade removes the group's rules.
  await keywordGroupRepo.deleteGroupByIdAndProject(existing.id, project.id);
}
