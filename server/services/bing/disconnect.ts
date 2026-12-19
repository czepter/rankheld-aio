import * as bingConnectionRepo from "#server/repositories/bing-connection.repo";
import * as bingSiteRepo from "#server/repositories/bing-site.repo";
import { requireOwnedProject } from "#server/services/projects/ownership";

/**
 * Removes the project's Bing site, which cascades every Bing dataset of the
 * project, then the connection when no other site uses it. Bing has no
 * revocation endpoint: only our rows go.
 */
export async function disconnectBingSite(args: {
  projectCuid: string;
  userId: string;
}): Promise<{ disconnected: boolean; deletedConnection: boolean }> {
  const project = await requireOwnedProject(args.userId, args.projectCuid);

  const deleted = await bingSiteRepo.deleteByProjectIdReturning(project.id);
  const connectionIds = [
    ...new Set(
      deleted
        .map((site) => site.bingConnectionId)
        .filter((id): id is number => typeof id === "number"),
    ),
  ];
  if (connectionIds.length === 0) {
    return { disconnected: deleted.length > 0, deletedConnection: false };
  }

  const stillUsed = new Set(
    (await bingSiteRepo.findByConnectionIds(connectionIds)).map(
      (site) => site.bingConnectionId,
    ),
  );
  const orphaned = connectionIds.filter((id) => !stillUsed.has(id));
  const removed = await bingConnectionRepo.deleteByIdsForUserReturning(
    orphaned,
    args.userId,
  );
  return { disconnected: true, deletedConnection: removed.length > 0 };
}
