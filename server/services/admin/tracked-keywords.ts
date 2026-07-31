import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";

import type { TrackedKeywordWithProjectRow } from "#server/repositories/tracked-keyword.repo";

/**
 * Service layer for server/api/admin/dataforseo/tracked-keywords.get.ts
 * (sub-project 5, workers-onto-service-layer). Admin-only, addressed by the
 * shared technical unit's numeric id rather than a project cuid — there is
 * no per-request user to scope ownership against, matching the adapter's
 * `requireAdmin` gate.
 */
export async function listTrackedKeywordsBySerpKeywordId(
  serpKeywordId: number,
): Promise<TrackedKeywordWithProjectRow[]> {
  return trackedKeywordRepo.listWithProjectBySerpKeywordId(serpKeywordId);
}
