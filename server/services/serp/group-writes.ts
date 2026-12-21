import * as trackedKeywordGroupRepo from "#server/repositories/tracked-keyword-group.repo";
import { isUniqueViolation, ServiceError } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";
import {
  normalizeKeywordGroupRules,
  type NormalizedKeywordGroupRule,
} from "#server/utils/keyword-group-rule-input";
import type { KeywordGroupRuleInput } from "~~/shared/types/keyword-groups";

/**
 * Write paths relocated from the previously-inline logic in
 * server/api/projects/[cuid]/tracked-keyword-groups/index.post.ts,
 * [groupId].patch.ts and [groupId].delete.ts (Task 5 of the sub-project 4
 * plan), database calls routed through
 * server/repositories/tracked-keyword-group.repo.ts. Mirrors the shape of
 * server/services/groups/keyword-group-writes.ts (Task 4).
 *
 * RE-RECORDED (spec 6.3 finding 7) — same change as
 * server/services/groups/keyword-group-writes.ts, whose docstring carries the
 * reasoning. Both writes used to be a loose sequence; the update path's
 * DELETE-then-INSERT could strip an existing, working group of every rule.
 * Both pairs are one transaction now, opened in
 * tracked-keyword-group.repo.ts because services may not import
 * `#server/db`. Nothing observable changes on the happy path.
 *
 * FIXED (spec 6.3 finding 5). The duplicate-name check here was dead: a
 * unique-constraint violation arrives as a `DrizzleQueryError` whose own
 * `.code` is undefined — the real `23505` is on `error.cause.code` — so the
 * local `code === "23505"` test never matched and a duplicate group name
 * answered with an uncaught 500 instead of the 409 this code plainly
 * intends. It now uses `isUniqueViolation` from #server/services/errors,
 * which walks the cause chain. The error shape was confirmed against a real
 * Postgres 16 rather than inferred.
 */

export type TrackedKeywordGroupWriteInput = {
  name: string;
  rules: ReadonlyArray<KeywordGroupRuleInput>;
};

function requireNonEmptyRules(
  input: TrackedKeywordGroupWriteInput,
): NormalizedKeywordGroupRule[] {
  const rules = normalizeKeywordGroupRules(input.rules);
  if (rules.length === 0) {
    throw new ServiceError(400, "At least one valid rule is required");
  }
  return rules;
}

/**
 * Resolves and authorizes a tracked keyword group ahead of a write, throwing
 * a 404 (`ServiceError`) if the project isn't owned by `userId` or the group
 * doesn't exist within it. Adapters call this BEFORE validating the request
 * body so an invalid body against a nonexistent/foreign group still resolves
 * to 404, matching the pre-service-extraction ordering.
 */
export async function resolveTrackedKeywordGroup(
  userId: string,
  projectCuid: string,
  groupCuid: string,
): Promise<trackedKeywordGroupRepo.TrackedKeywordGroupRow> {
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.write",
  );
  const group = await trackedKeywordGroupRepo.findByProjectAndCuid(
    project.id,
    groupCuid,
  );
  if (!group) throw new ServiceError(404, "Tracked keyword group not found");
  return group;
}

/** POST /api/projects/[cuid]/tracked-keyword-groups. */
export async function createTrackedKeywordGroup(
  userId: string,
  projectCuid: string,
  input: TrackedKeywordGroupWriteInput,
): Promise<{ id: string; name: string }> {
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.write",
  );
  const rules = requireNonEmptyRules(input);

  let inserted: { id: number; cuid: string; name: string };
  try {
    inserted = await trackedKeywordGroupRepo.insertGroupWithRules(
      { projectId: project.id, name: input.name },
      rules.map((rule) => ({
        mode: rule.mode,
        term: rule.term,
        normalizedTerm: rule.normalizedTerm,
      })),
    );
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ServiceError(409, "Gruppenname bereits vergeben");
    }
    throw error;
  }

  return { id: inserted.cuid, name: inserted.name };
}

/** PATCH /api/projects/[cuid]/tracked-keyword-groups/[groupId]. */
export async function updateTrackedKeywordGroup(
  userId: string,
  projectCuid: string,
  groupCuid: string,
  input: TrackedKeywordGroupWriteInput,
): Promise<{ ok: true }> {
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.write",
  );

  const group = await trackedKeywordGroupRepo.findByProjectAndCuid(
    project.id,
    groupCuid,
  );
  if (!group) throw new ServiceError(404, "Tracked keyword group not found");

  const rules = requireNonEmptyRules(input);

  try {
    await trackedKeywordGroupRepo.renameGroupAndReplaceRules(
      group.id,
      input.name,
      rules.map((rule) => ({
        mode: rule.mode,
        term: rule.term,
        normalizedTerm: rule.normalizedTerm,
      })),
    );
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ServiceError(409, "Gruppenname bereits vergeben");
    }
    throw error;
  }

  return { ok: true };
}

/** DELETE /api/projects/[cuid]/tracked-keyword-groups/[groupId]. */
export async function deleteTrackedKeywordGroup(
  userId: string,
  projectCuid: string,
  groupCuid: string,
): Promise<{ ok: true }> {
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.write",
  );

  const group = await trackedKeywordGroupRepo.findByProjectAndCuid(
    project.id,
    groupCuid,
  );
  if (!group) throw new ServiceError(404, "Tracked keyword group not found");

  // FK cascade/set-null (rules, tracked_keywords.group_id) handled by the
  // schema, not application code.
  await trackedKeywordGroupRepo.deleteById(group.id);

  return { ok: true };
}
