import { asSystem } from "#server/services/context";
import {
  pruneOldSubmissions,
  runAutoSubmit,
} from "#server/services/indexnow/auto-submit";

import { toJobError } from "../lib/job-failures";
import { jobLogger } from "../lib/job-logger";

interface IndexNowAutoSubmitJob {
  data: { projectId: number };
}

/** One project's sitemap changes, after a crawl. */
export async function processIndexNowAutoSubmit(job: IndexNowAutoSubmitJob) {
  const log = jobLogger(job).child({ projectId: job.data.projectId });
  const system = asSystem("indexnow-auto-submit");

  try {
    const outcome = await runAutoSubmit(system, job.data.projectId);
    // The log is kept a year; until the daily maintenance task exists this is
    // where older rows go.
    const pruned = await pruneOldSubmissions(system);
    log.info({ ...outcome, pruned }, "indexnow auto-submit finished");
    return { ...outcome, pruned };
  } catch (error) {
    log.error({ err: error }, "indexnow auto-submit failed");
    throw toJobError(error);
  }
}
