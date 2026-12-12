import * as pageRepo from "#server/repositories/page.repo";

/**
 * Service layer for server/workers/processors/cwv-on-discovery.ts
 * (sub-project 5, workers-onto-service-layer). The processor keeps every
 * piece of logic that isn't a DB call (Browserless fetch/URL-validation/
 * metric extraction, event publishing); the writes of a run are in `runs.ts`.
 */

export async function findPageForCwvOnDiscovery(pageId: number) {
  return pageRepo.findByIdWithProjectId(pageId);
}
