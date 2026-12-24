import * as userRepo from "#server/repositories/user.repo";
import { isSystemContext, type Actor } from "#server/services/context";
import { ServiceError } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";
import { getInstanceSetting } from "#server/services/settings/instance-settings";
import type { AiVisibilityAccess } from "~~/shared/utils/ai-visibility";
import type { Capability } from "~~/shared/utils/project-capabilities";

/**
 * Who has AI visibility (RANKH-110, ADR-015). The one place that decides, for
 * routes, the project list, the cron and the jobs.
 */

/**
 * `admins` needs both sides: the project's owner is an active instance admin,
 * and so is whoever asks. A background job asks as the system and is decided
 * by the owner alone.
 */
export function decideAiVisibility(input: {
  access: AiVisibilityAccess;
  ownerIsAdmin: boolean;
  actorIsAdminOrSystem: boolean;
}): boolean {
  switch (input.access) {
    case "everyone":
      return true;
    case "admins":
      return input.ownerIsAdmin && input.actorIsAdminOrSystem;
    default:
      return false;
  }
}

export function getAiVisibilityAccess(): Promise<AiVisibilityAccess> {
  return getInstanceSetting("aiVisibility.access");
}

/**
 * The owners among `ownerIds` in whose projects `actor` has the feature, with
 * one lookup for all of them. "Admin" means an active instance admin, as in
 * `isActiveAdminUser`.
 */
export async function ownersWithAiVisibility(
  actor: Actor,
  ownerIds: readonly string[],
): Promise<Set<string>> {
  const access = await getAiVisibilityAccess();
  const asked = isSystemContext(actor) ? ownerIds : [...ownerIds, actor];
  const admins = new Set(
    access === "admins"
      ? await userRepo.findActiveAdminIds([...new Set(asked)])
      : [],
  );
  const actorIsAdminOrSystem = isSystemContext(actor) || admins.has(actor);
  return new Set(
    ownerIds.filter((ownerId) =>
      decideAiVisibility({
        access,
        ownerIsAdmin: admins.has(ownerId),
        actorIsAdminOrSystem,
      }),
    ),
  );
}

/** Whether `actor` has the feature in a project of `ownerId`. */
export async function hasAiVisibility(
  actor: Actor,
  ownerId: string,
): Promise<boolean> {
  return (await ownersWithAiVisibility(actor, [ownerId])).has(ownerId);
}

async function assertAiVisibility(actor: Actor, ownerId: string) {
  if (!(await hasAiVisibility(actor, ownerId))) {
    throw new ServiceError(404, "Not found");
  }
}

/**
 * `requireProjectAccess` for the routes of AI visibility. A stranger gets its
 * 404 of a missing project before the tier is looked at. Someone without the
 * feature gets a 404 also where a missing capability would answer 403.
 */
export async function requireAiVisibilityProject(
  actor: Actor,
  projectCuid: string,
  capability: Capability,
) {
  let project;
  try {
    project = await requireProjectAccess(actor, projectCuid, capability);
  } catch (error) {
    // A 403 is only for someone who can open the project. With `everyone`
    // there is nothing to hide, so no second lookup.
    if (
      error instanceof ServiceError &&
      error.statusCode === 403 &&
      (await getAiVisibilityAccess()) !== "everyone"
    ) {
      const open = await requireProjectAccess(
        actor,
        projectCuid,
        "project.read",
      );
      await assertAiVisibility(actor, open.userId);
    }
    throw error;
  }
  await assertAiVisibility(actor, project.userId);
  return project;
}
