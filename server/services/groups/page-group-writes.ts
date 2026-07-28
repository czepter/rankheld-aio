import * as pageGroupRepo from "#server/repositories/page-group.repo";
import {
  fetchCanonicalPageGroupMetricRows,
  loadPageGroupByCuid,
  type PageGroupRecord,
} from "#server/services/groups/page-group-metrics";
import {
  buildPageGroupDetail,
  findMatchingPageGroupPages,
} from "#server/services/groups/page-group-presentation";
import { ServiceError } from "#server/services/errors";
import { requireOwnedProject } from "#server/services/projects/ownership";
import { normalizePageGroupRules } from "#server/utils/page-group-rule-input";
import type { ProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import type {
  PageGroupDetail,
  PageGroupRuleInput,
} from "~~/shared/types/page-groups";

/**
 * Write paths relocated from
 * server/api/projects/[cuid]/page-groups/index.post.ts and
 * [groupId].put.ts / [groupId].delete.ts (Task 4 of the sub-project 4 plan),
 * with database calls routed through
 * server/repositories/page-group.repo.ts.
 *
 * Both writes stay NOT transactional, matching the frozen characterization:
 * create is INSERT group, then INSERT rules (a crash between the two leaves a
 * group with zero rules); update is UPDATE name, DELETE all rules, INSERT the
 * new rule set (a crash after the DELETE but before the INSERT leaves the
 * group with zero rules). Do not wrap either in a transaction.
 *
 * `isUniqueViolation` below is preserved as dead code on purpose — same
 * finding as server/services/groups/keyword-group-writes.ts: a
 * unique-constraint violation on insert/update arrives as a
 * `DrizzleQueryError` whose own `.code`/`.message` never match, so the raw
 * error propagates uncaught instead of a 409. Frozen by the characterization
 * tests — do not fix it here.
 */

export type PageGroupWriteInput = {
  name: string;
  rules: ReadonlyArray<PageGroupRuleInput>;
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
): Promise<PageGroupDetail> {
  const group = await loadPageGroupByCuid(projectId, groupCuid);
  if (!group) {
    throw new ServiceError(500, "Page group not found after write");
  }

  const pages = await fetchCanonicalPageGroupMetricRows({
    projectId,
    filters,
    now,
  });
  const { matched, capped } = findMatchingPageGroupPages(group, pages);

  return buildPageGroupDetail({ group, matched, capped });
}

/**
 * Resolves and authorizes a page group ahead of a write, throwing a 404
 * (`ServiceError`) if the project isn't owned by `userId` or the group
 * doesn't exist within it. Adapters call this BEFORE validating the request
 * body so an invalid body against a nonexistent/foreign group still resolves
 * to 404, matching the pre-service-extraction ordering.
 */
export async function resolvePageGroup(
  userId: string,
  projectCuid: string,
  groupCuid: string,
): Promise<PageGroupRecord> {
  const project = await requireOwnedProject(userId, projectCuid);
  const existing = await loadPageGroupByCuid(project.id, groupCuid);
  if (!existing) throw new ServiceError(404, "Page group not found");
  return existing;
}

/** POST /api/projects/[cuid]/page-groups. */
export async function createPageGroup(
  userId: string,
  projectCuid: string,
  input: PageGroupWriteInput,
  filters: ProjectPerformanceRequestFilters,
  now: Date = new Date(),
): Promise<PageGroupDetail> {
  const project = await requireOwnedProject(userId, projectCuid);

  const rules = normalizePageGroupRules(input.rules);
  if (rules.length === 0) {
    throw new ServiceError(400, "At least one valid rule is required");
  }

  let inserted: { id: number; cuid: string };
  try {
    inserted = await pageGroupRepo.insertGroup({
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

  await pageGroupRepo.insertRulesIgnoringDuplicates(
    rules.map((rule) => ({
      groupId: inserted.id,
      field: rule.field,
      mode: rule.mode,
      term: rule.term,
      normalizedTerm: rule.normalizedTerm,
      updatedAt: now,
    })),
  );

  return loadDetailForGroup(project.id, inserted.cuid, filters, now);
}

/** PUT /api/projects/[cuid]/page-groups/[groupId]. */
export async function updatePageGroup(
  userId: string,
  projectCuid: string,
  groupCuid: string,
  input: PageGroupWriteInput,
  filters: ProjectPerformanceRequestFilters,
  now: Date = new Date(),
): Promise<PageGroupDetail> {
  const project = await requireOwnedProject(userId, projectCuid);

  const existing = await loadPageGroupByCuid(project.id, groupCuid);
  if (!existing) throw new ServiceError(404, "Page group not found");

  const rules = normalizePageGroupRules(input.rules);
  if (rules.length === 0) {
    throw new ServiceError(400, "At least one valid rule is required");
  }

  try {
    await pageGroupRepo.updateGroupName(existing.id, input.name, now);
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ServiceError(409, "Gruppenname bereits vergeben");
    }
    throw error;
  }

  await pageGroupRepo.deleteRulesByGroupId(existing.id);
  await pageGroupRepo.insertRulesIgnoringDuplicates(
    rules.map((rule) => ({
      groupId: existing.id,
      field: rule.field,
      mode: rule.mode,
      term: rule.term,
      normalizedTerm: rule.normalizedTerm,
      updatedAt: now,
    })),
  );

  return loadDetailForGroup(project.id, groupCuid, filters, now);
}

/** DELETE /api/projects/[cuid]/page-groups/[groupId]. */
export async function deletePageGroup(
  userId: string,
  projectCuid: string,
  groupCuid: string,
): Promise<void> {
  const project = await requireOwnedProject(userId, projectCuid);

  const existing = await loadPageGroupByCuid(project.id, groupCuid);
  if (!existing) throw new ServiceError(404, "Page group not found");

  await pageGroupRepo.deleteGroupByIdAndProject(existing.id, project.id);
}
