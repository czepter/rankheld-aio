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
import { isUniqueViolation, ServiceError } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";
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
 * RE-RECORDED (spec 6.3 finding 7). Both writes used to be a loose sequence,
 * matching the frozen characterization — create was INSERT group then INSERT
 * rules, update was UPDATE name, DELETE all rules, INSERT the new set. The
 * update path was the one that mattered: a failure after the DELETE does not
 * leave a half-created group, it strips an EXISTING, working group of every
 * rule, so it silently matches nothing. That is data loss on a routine edit,
 * and freezing it was the wrong call. Both pairs are one transaction now,
 * opened in keyword-group.repo.ts because services may not import
 * `#server/db` (the layering ESLint rule) — the same reason
 * annotation.repo.ts's `createWithLinks`/`updateWithLinks` open theirs there.
 * On the happy path nothing observable changes: same rows, same response.
 *
 * FIXED (spec 6.3 finding 5). The duplicate-name check here was dead —
 * a unique-constraint violation arrives as a `DrizzleQueryError` whose own
 * `.code` is undefined (the real `23505` is on `error.cause.code`) and whose
 * own `.message` is `Failed query: ...`, so neither the code test nor the
 * `/unique/i` fallback matched and a duplicate name answered with an uncaught
 * 500. It now uses `isUniqueViolation` from #server/services/errors, which
 * walks the cause chain.
 */

export type KeywordGroupWriteInput = {
  name: string;
  rules: ReadonlyArray<KeywordGroupRuleInput>;
};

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
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.write",
  );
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
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.write",
  );

  const rules = normalizeKeywordGroupRules(input.rules);
  if (rules.length === 0) {
    throw new ServiceError(400, "At least one valid rule is required");
  }

  let inserted: { id: number; cuid: string; name: string };
  try {
    inserted = await keywordGroupRepo.insertGroupWithRules(
      { projectId: project.id, name: input.name, updatedAt: now },
      rules.map((rule) => ({
        mode: rule.mode,
        term: rule.term,
        normalizedTerm: rule.normalizedTerm,
        updatedAt: now,
      })),
    );
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ServiceError(409, "Gruppenname bereits vergeben");
    }
    throw error;
  }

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
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.write",
  );

  const existing = await loadKeywordGroupByCuid(project.id, groupCuid);
  if (!existing) throw new ServiceError(404, "Keyword group not found");

  const rules = normalizeKeywordGroupRules(input.rules);
  if (rules.length === 0) {
    throw new ServiceError(400, "At least one valid rule is required");
  }

  // The rename still runs first inside the transaction, so a name clash aborts
  // before the rules are touched. It no longer has to: the clash now rolls the
  // rule replacement back with it either way.
  try {
    await keywordGroupRepo.renameGroupAndReplaceRules(
      existing.id,
      input.name,
      now,
      rules.map((rule) => ({
        mode: rule.mode,
        term: rule.term,
        normalizedTerm: rule.normalizedTerm,
        updatedAt: now,
      })),
    );
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ServiceError(409, "Gruppenname bereits vergeben");
    }
    throw error;
  }

  return loadDetailForGroup(project.id, groupCuid, filters, now);
}

/** DELETE /api/projects/[cuid]/groups/[groupId]. */
export async function deleteKeywordGroup(
  userId: string,
  projectCuid: string,
  groupCuid: string,
): Promise<void> {
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.write",
  );

  const existing = await loadKeywordGroupByCuid(project.id, groupCuid);
  if (!existing) throw new ServiceError(404, "Keyword group not found");

  // FK ON DELETE cascade removes the group's rules.
  await keywordGroupRepo.deleteGroupByIdAndProject(existing.id, project.id);
}
