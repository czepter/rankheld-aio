import * as cwvRunRepo from "#server/repositories/cwv-run.repo";
import * as pageRepo from "#server/repositories/page.repo";

/**
 * Service layer for server/workers/processors/cwv-on-discovery.ts
 * (sub-project 5, workers-onto-service-layer). The processor keeps every
 * piece of logic that isn't a DB call (Browserless fetch/URL-validation/
 * metric extraction, event publishing) — this only carries the two
 * DB-touching steps it used to run inline.
 */

export async function findPageForCwvOnDiscovery(pageId: number) {
  return pageRepo.findByIdWithProjectId(pageId);
}

export async function insertCwvRun(values: cwvRunRepo.CwvRunInsert) {
  return cwvRunRepo.insertRun(values);
}
