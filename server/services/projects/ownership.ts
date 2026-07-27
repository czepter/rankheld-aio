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
