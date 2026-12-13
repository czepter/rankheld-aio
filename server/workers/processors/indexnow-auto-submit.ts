import { asSystem } from "#server/services/context";
import { runAutoSubmit } from "#server/services/indexnow/auto-submit";

import { toJobError } from "../lib/job-failures";
import { jobLogger } from "../lib/job-logger";

interface IndexNowAutoSubmitJob {
  data: { projectId: number };
}

/** One project's sitemap changes, after a crawl. */
export async function processIndexNowAutoSubmit(job: IndexNowAutoSubmitJob) {
  const log = jobLogger(job).child({ projectId: job.data.projectId });

  try {
    const outcome = await runAutoSubmit(
      asSystem("indexnow-auto-submit"),
      job.data.projectId,
    );
    log.info({ ...outcome }, "indexnow auto-submit finished");
    return outcome;
  } catch (error) {
    log.error({ err: error }, "indexnow auto-submit failed");
    throw toJobError(error);
  }
}
