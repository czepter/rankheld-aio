import * as trackedKeywordGroupRepo from "#server/repositories/tracked-keyword-group.repo";
import { ServiceError } from "#server/services/errors";
import { requireOwnedProject } from "#server/services/projects/ownership";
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
 * Both writes stay NOT transactional, matching the frozen characterization:
 * create is INSERT group, then INSERT rules (a crash between the two leaves a
 * group with zero rules); update is UPDATE name, DELETE all rules, INSERT the
 * new rule set (a crash after the DELETE but before the INSERT leaves the
 * group with zero rules). Do not wrap either in a transaction.
 *
 * `isUniqueViolation` below is preserved as dead code on purpose, exactly as
 * in keyword-group-writes.ts: under this drizzle-orm version a
 * unique-constraint violation on insert/update arrives as a
 * `DrizzleQueryError` whose own `.code` is undefined (the real `23505` is on
 * `error.cause.code`) and whose own `.message` never contains "unique", so
 * both of its checks miss and the raw error propagates uncaught instead of a
 * 409. This is frozen by the characterization tests — do not fix it here.
 */

export type TrackedKeywordGroupWriteInput = {
  name: string;
  rules: ReadonlyArray<KeywordGroupRuleInput>;
};

function isUniqueViolation(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code;
  return code === "23505" || /unique/i.test(String((error as Error)?.message));
}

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
  const project = await requireOwnedProject(userId, projectCuid);
  const group = await trackedKeywordGroupRepo.findByProjectAndCuid(project.id, groupCuid);
  if (!group) throw new ServiceError(404, "Tracked keyword group not found");
  return group;
}

/** POST /api/projects/[cuid]/tracked-keyword-groups. */
export async function createTrackedKeywordGroup(
  userId: string,
  projectCuid: string,
  input: TrackedKeywordGroupWriteInput,
): Promise<{ id: string; name: string }> {
  const project = await requireOwnedProject(userId, projectCuid);
  const rules = requireNonEmptyRules(input);

  let inserted: { id: number; cuid: string; name: string };
  try {
    inserted = await trackedKeywordGroupRepo.insert({
      projectId: project.id,
      name: input.name,
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ServiceError(409, "Gruppenname bereits vergeben");
    }
    throw error;
  }

  await trackedKeywordGroupRepo.insertRulesIgnoringDuplicates(
    rules.map((rule) => ({
      groupId: inserted.id,
      mode: rule.mode,
      term: rule.term,
      normalizedTerm: rule.normalizedTerm,
    })),
  );

  return { id: inserted.cuid, name: inserted.name };
}

/** PATCH /api/projects/[cuid]/tracked-keyword-groups/[groupId]. */
export async function updateTrackedKeywordGroup(
  userId: string,
  projectCuid: string,
  groupCuid: string,
  input: TrackedKeywordGroupWriteInput,
): Promise<{ ok: true }> {
  const project = await requireOwnedProject(userId, projectCuid);

  const group = await trackedKeywordGroupRepo.findByProjectAndCuid(
    project.id,
    groupCuid,
  );
  if (!group) throw new ServiceError(404, "Tracked keyword group not found");

  const rules = requireNonEmptyRules(input);

  try {
    await trackedKeywordGroupRepo.updateName(group.id, input.name);
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ServiceError(409, "Gruppenname bereits vergeben");
    }
    throw error;
  }

  await trackedKeywordGroupRepo.deleteRulesByGroupId(group.id);
  await trackedKeywordGroupRepo.insertRulesIgnoringDuplicates(
    rules.map((rule) => ({
      groupId: group.id,
      mode: rule.mode,
      term: rule.term,
      normalizedTerm: rule.normalizedTerm,
    })),
  );

  return { ok: true };
}

/** DELETE /api/projects/[cuid]/tracked-keyword-groups/[groupId]. */
export async function deleteTrackedKeywordGroup(
  userId: string,
  projectCuid: string,
  groupCuid: string,
): Promise<{ ok: true }> {
  const project = await requireOwnedProject(userId, projectCuid);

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
