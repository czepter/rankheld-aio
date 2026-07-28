import * as pageRepo from "#server/repositories/page.repo";
import { enqueueAdminPageStatusChecks } from "#server/utils/admin-page-status-checks";

/**
 * Service layer for server/api/admin/page-status-checks.post.ts (sub-project
 * 5, workers-onto-service-layer). Admin-only fan-out tool with no per-request
 * user to scope ownership against — `projectCuid` is an optional filter, not
 * an ownership boundary, matching the adapter's `requireAdmin` gate.
 */
export async function runAdminPageStatusChecks(
  projectCuid: string | null,
): Promise<{ queuedPages: number; projectCuid: string | null }> {
  const pagesToCheck = projectCuid
    ? await pageRepo.listIdsAndProjectIdsByProjectCuid(projectCuid)
    : await pageRepo.listAllIdsAndProjectIds();

  return {
    ...(await enqueueAdminPageStatusChecks(pagesToCheck)),
    projectCuid,
  };
}
