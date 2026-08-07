import * as projectDeleteRepo from "#server/repositories/project-delete.repo";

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
  return projectDeleteRepo.deleteProjectForUser(args, database);
}
