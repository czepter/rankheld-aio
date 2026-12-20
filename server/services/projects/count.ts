import * as projectRepo from "#server/repositories/project.repo";

/**
 * Service layer for server/api/projects/count.get.ts (sub-project 5,
 * workers-onto-service-layer). Moved verbatim: every project row owned by
 * the user, reduced to a count. Kept as a separate lightweight lookup (not
 * folded into list.ts's heavier metric-joining `listProjectsForUser`) for
 * the same reason the original comment gives — cheap enough to run on every
 * authenticated page load.
 */
export async function countProjectsForUser(userId: string): Promise<number> {
  const rows = await projectRepo.listForMember(userId);
  return rows.length;
}
