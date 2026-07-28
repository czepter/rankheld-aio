import * as projectRepo from "#server/repositories/project.repo";
import * as unsafeProjectRepo from "#server/repositories/project-unsafe.repo";
import { isSystemContext } from "#server/services/context";
import { ServiceError } from "#server/services/errors";

import type { Actor } from "#server/services/context";

/**
 * The single ownership check for project-scoped services. For a user actor
 * (a userId string), because userId is a required parameter, forgetting the
 * check is a type error at the call site rather than a silent data leak.
 *
 * For a system actor (`asSystem(...)`, see server/services/context.ts —
 * BullMQ workers and other unauthenticated call paths), the project is
 * resolved by cuid alone, with no ownership check: there is no user to check
 * ownership against. It still 404s when the project genuinely does not
 * exist.
 *
 * Not-found and not-owned both raise 404 so the API does not disclose which
 * project cuids exist.
 */
export async function requireOwnedProject(
  actor: Actor,
  projectCuid: string,
): Promise<projectRepo.ProjectRow> {
  const project = isSystemContext(actor)
    ? await unsafeProjectRepo.findByCuidUnsafeNoOwnershipCheck(projectCuid)
    : await projectRepo.findByCuidAndUser(projectCuid, actor);
  if (!project) throw new ServiceError(404, "Project not found");
  return project;
}

/**
 * Ownership-scoped project lookup that returns `null` instead of throwing on
 * not-found/not-owned, for call sites that pre-date `ServiceError` and expect
 * a nullable result rather than a 404 throw (e.g. the MCP annotation
 * adapters, which use `null` to signal "nothing to do" rather than raising).
 */
export async function findOwnedProjectOrNull(
  actor: Actor,
  projectCuid: string,
): Promise<projectRepo.ProjectRow | null> {
  try {
    return await requireOwnedProject(actor, projectCuid);
  } catch (error) {
    if (error instanceof ServiceError && error.statusCode === 404) {
      return null;
    }
    throw error;
  }
}
