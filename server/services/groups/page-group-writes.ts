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
import { isUniqueViolation, ServiceError } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";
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
 * RE-RECORDED (spec 6.3 finding 7) — same change as
 * server/services/groups/keyword-group-writes.ts, whose docstring carries the
 * reasoning. Both writes used to be a loose sequence; the update path's
 * DELETE-then-INSERT could strip an existing, working group of every rule.
 * Both pairs are one transaction now, opened in page-group.repo.ts because
 * services may not import `#server/db`. Nothing observable changes on the
 * happy path.
 *
 * FIXED (spec 6.3 finding 5) — same finding as
 * server/services/groups/keyword-group-writes.ts: a unique-constraint
 * violation arrives as a `DrizzleQueryError` whose own `.code`/`.message`
 * never match, so the duplicate-name check was dead and a duplicate answered
 * with an uncaught 500. Now uses `isUniqueViolation` from
 * #server/services/errors, which walks the cause chain.
 */

export type PageGroupWriteInput = {
  name: string;
  rules: ReadonlyArray<PageGroupRuleInput>;
};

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
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.write",
  );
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
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.write",
  );

  const rules = normalizePageGroupRules(input.rules);
  if (rules.length === 0) {
    throw new ServiceError(400, "At least one valid rule is required");
  }

  let inserted: { id: number; cuid: string };
  try {
    inserted = await pageGroupRepo.insertGroupWithRules(
      { projectId: project.id, name: input.name, updatedAt: now },
      rules.map((rule) => ({
        field: rule.field,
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

/** PUT /api/projects/[cuid]/page-groups/[groupId]. */
export async function updatePageGroup(
  userId: string,
  projectCuid: string,
  groupCuid: string,
  input: PageGroupWriteInput,
  filters: ProjectPerformanceRequestFilters,
  now: Date = new Date(),
): Promise<PageGroupDetail> {
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.write",
  );

  const existing = await loadPageGroupByCuid(project.id, groupCuid);
  if (!existing) throw new ServiceError(404, "Page group not found");

  const rules = normalizePageGroupRules(input.rules);
  if (rules.length === 0) {
    throw new ServiceError(400, "At least one valid rule is required");
  }

  try {
    await pageGroupRepo.renameGroupAndReplaceRules(
      existing.id,
      input.name,
      now,
      rules.map((rule) => ({
        field: rule.field,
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

/** DELETE /api/projects/[cuid]/page-groups/[groupId]. */
export async function deletePageGroup(
  userId: string,
  projectCuid: string,
  groupCuid: string,
): Promise<void> {
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.write",
  );

  const existing = await loadPageGroupByCuid(project.id, groupCuid);
  if (!existing) throw new ServiceError(404, "Page group not found");

  await pageGroupRepo.deleteGroupByIdAndProject(existing.id, project.id);
}
