import { UnrecoverableError } from "bullmq";

import { ServiceError } from "#server/services/errors";
import { computeProjectSearchOpportunities } from "#server/services/performance/search-opportunities";
import { enqueueAllProjectSearchOpportunities } from "#server/services/performance/search-opportunities-enqueue";

import { jobLogger } from "../lib/job-logger";

interface SearchOpportunitiesJob {
  data: {
    /** Absent on the daily fan-out job. */
    projectId?: number;
    triggeredBy?: string;
  };
}

/**
 * The daily job (no `projectId`) fans out one deduplicated job per project
 * with analytics; a job with a `projectId` ranks that project's pages.
 */
export async function processSearchOpportunities(job: SearchOpportunitiesJob) {
  const log = jobLogger(job);
  const { projectId, triggeredBy = "unknown" } = job.data;

  if (projectId === undefined) {
    const summary = await enqueueAllProjectSearchOpportunities(triggeredBy);
    log.info(summary, "search opportunities fan-out queued");
    return summary;
  }

  try {
    const summary = await computeProjectSearchOpportunities(projectId);
    log.info(
      { projectId, status: summary.status, pages: summary.pages },
      "search opportunities computed",
    );
    return summary;
  } catch (error) {
    // A deleted project never comes back: retrying cannot help.
    if (error instanceof ServiceError && error.statusCode === 404) {
      throw new UnrecoverableError(`Project ${projectId} not found`);
    }
    throw error;
  }
}
