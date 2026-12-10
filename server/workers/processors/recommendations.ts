import { UnrecoverableError } from "bullmq";

import { computeProjectRecommendations } from "#server/services/recommendations/compute";
import { enqueueAllProjectRecommendations } from "#server/services/recommendations/enqueue";
import { ServiceError } from "#server/services/errors";

import { jobLogger } from "../lib/job-logger";

interface RecommendationsJob {
  data: {
    /** Absent on the daily fan-out job. */
    projectId?: number;
    triggeredBy?: string;
  };
}

/**
 * The daily job (no `projectId`) fans out one deduplicated job per project;
 * a job with a `projectId` recomputes that project's "Maßnahmen".
 */
export async function processRecommendations(job: RecommendationsJob) {
  const log = jobLogger(job);
  const { projectId, triggeredBy = "unknown" } = job.data;

  if (projectId === undefined) {
    const summary = await enqueueAllProjectRecommendations(triggeredBy);
    log.info(summary, "recommendations fan-out queued");
    return summary;
  }

  try {
    const summary = await computeProjectRecommendations(projectId);
    log.info(summary, "recommendations computed");
    return summary;
  } catch (error) {
    // A deleted project never comes back: retrying cannot help.
    if (error instanceof ServiceError && error.statusCode === 404) {
      throw new UnrecoverableError(`Project ${projectId} not found`);
    }
    throw error;
  }
}
