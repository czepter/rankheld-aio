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

/**
 * Records that a CWV run was attempted and failed.
 *
 * A failed run used to write nothing at all — no row, no event, no counter,
 * just a rejected promise. From the database's point of view a page that has
 * never been measured and a page whose every measurement has failed for
 * months are indistinguishable, so no dashboard could show the difference
 * and nobody found out.
 *
 * `cwv_runs.error_message` has existed since the table was created; nothing
 * ever wrote it. The row carries null metrics, and
 * `listByProjectIdOrderedByCapturedAtDesc` filters those rows out of the
 * report, so a failure is visible to anyone querying the table without
 * making a broken page render as a perfect one (null metrics read as 0,
 * and 0 scores "good" on all three vitals).
 */
export async function insertFailedCwvRun(input: {
  pageId: number;
  projectId: number;
  device?: string;
  errorMessage: string;
}) {
  return cwvRunRepo.insertRun({
    pageId: input.pageId,
    projectId: input.projectId,
    device: input.device ?? "mobile",
    errorMessage: input.errorMessage.slice(0, 1000),
  });
}
