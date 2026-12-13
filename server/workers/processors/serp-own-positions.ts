import { fillOwnPositionsForProject } from "#server/services/serp/own-positions";

type SerpOwnPositionsJob = {
  data: { projectId: number; triggeredBy?: string };
};

/**
 * Adapter: unwraps the BullMQ job payload and calls the service. The logic
 * (which stored days lack a position for the project's domain) lives in
 * server/services/serp/own-positions.ts.
 */
export async function processSerpOwnPositions(job: SerpOwnPositionsJob) {
  const stored = await fillOwnPositionsForProject(job.data.projectId);
  return { projectId: job.data.projectId, stored };
}
