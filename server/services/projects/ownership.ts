import * as projectRepo from "#server/repositories/project.repo";
import { ServiceError } from "#server/services/errors";

/**
 * The single ownership check for project-scoped services. Because userId is a
 * required parameter, forgetting the check is a type error at the call site
 * rather than a silent data leak.
 *
 * Not-found and not-owned both raise 404 so the API does not disclose which
 * project cuids exist.
 */
export async function requireOwnedProject(
  userId: string,
  projectCuid: string,
): Promise<projectRepo.ProjectRow> {
  const project = await projectRepo.findByCuidAndUser(projectCuid, userId);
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
  userId: string,
  projectCuid: string,
): Promise<projectRepo.ProjectRow | null> {
  try {
    return await requireOwnedProject(userId, projectCuid);
  } catch (error) {
    if (error instanceof ServiceError && error.statusCode === 404) {
      return null;
    }
    throw error;
  }
}
