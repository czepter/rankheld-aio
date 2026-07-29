import * as cwvRunRepo from "#server/repositories/cwv-run.repo";
import * as pageRepo from "#server/repositories/page.repo";
import * as projectRepo from "#server/repositories/project.repo";

/**
 * Service layer for server/workers/processors/cwv-scheduled.ts (sub-project
 * 5, workers-onto-service-layer). The processor keeps every piece of logic
 * that isn't a DB call (Browserless fetch/URL-validation/metric extraction,
 * event publishing, per-page error handling) — this only carries the
 * DB-touching steps it used to run inline.
 *
 * There is deliberately no `findProjectForCwvScheduled` here any more. It was
 * a one-line pass-through of `findProjectByIdAsSystem` with a different name
 * and no added logic, and two sibling services had grown their own — three
 * names for one call, while t2-derive.ts and pages/status-check.ts called it
 * directly. The processors now all call it directly, which also keeps
 * `rg "asSystem\("` a complete inventory of every ownership bypass rather
 * than one that has to be followed a hop into a service.
 */

const SAMPLE_SIZE = 5;

/**
 * Sample 5-10 representative pages from a project. Orders by most recent GSC
 * activity (via lastSeenDate) to get relevant pages. Moved verbatim from
 * `sampleProjectPages` in cwv-scheduled.ts — the try/catch logging around
 * the query stays in the processor (it is adapter-level error narration, not
 * logic).
 */
export async function sampleProjectPages(
  projectId: number,
): Promise<Array<{ id: number; url: string }>> {
  return pageRepo.sampleByProjectOrderedByLastSeen(projectId, SAMPLE_SIZE);
}

export type {
  CwvRunInsert,
  CwvRunRow,
} from "#server/repositories/cwv-run.repo";

export async function insertCwvRun(values: cwvRunRepo.CwvRunInsert) {
  return cwvRunRepo.insertRun(values);
}

/**
 * Records that one sampled page's CWV run failed — see
 * `insertFailedCwvRun` in server/services/cwv/on-discovery.ts for the full
 * rationale. Same shape, same null metrics, same exclusion from the report.
 */
export async function insertFailedCwvRun(input: {
  pageId: number;
  projectId: number;
  errorMessage: string;
}) {
  return cwvRunRepo.insertRun({
    pageId: input.pageId,
    projectId: input.projectId,
    device: "mobile",
    errorMessage: input.errorMessage.slice(0, 1000),
  });
}

export async function touchProjectUpdatedAt(projectId: number): Promise<void> {
  await projectRepo.touchUpdatedAtById(projectId);
}
