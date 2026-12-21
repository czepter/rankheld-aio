import * as projectDeleteRepo from "#server/repositories/project-delete.repo";
import { disconnectAnalyticsForProjectDelete } from "#server/services/analytics/connect";
import { requireProjectAccess } from "#server/services/projects/access";

/**
 * Service-layer entry point for DELETE /api/projects/[cuid], relocated from
 * server/utils/project-delete.ts. The cascade-delete transaction (resolve
 * the owned project, delete it, clean up orphaned GSC connections) is a
 * single persistence unit and stays entirely in
 * server/repositories/project-delete.repo.ts — see that file's doc comment
 * for why it isn't split further. This service exists because adapters may
 * not import repositories directly (`#server/repositories/*` is banned for
 * `server/api/**`); it is the sanctioned call path, not a compatibility
 * re-export of the old util.
 */
export type DeleteProjectForUserArgs =
  projectDeleteRepo.DeleteProjectForUserArgs;
export type ProjectDeleteDatabase = projectDeleteRepo.ProjectDeleteDatabase;

export async function deleteProjectForUser(
  args: DeleteProjectForUserArgs,
  database?: ProjectDeleteDatabase,
) {
  // Only the owner deletes. A member is told so (403), a stranger gets the
  // same 404 as for an unknown project; the transaction below still scopes its
  // own query to the owner.
  await requireProjectAccess(args.userId, args.projectCuid, "project.delete");
  // Before the project goes: the analytics grant is revoked and its tokens are
  // deleted, which the project's own cascade would leave behind (the
  // connection belongs to the user, not to the project).
  await disconnectAnalyticsForProjectDelete(args);
  return projectDeleteRepo.deleteProjectForUser(args, database);
}
