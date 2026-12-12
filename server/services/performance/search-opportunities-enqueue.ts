import { componentLogger } from "#server/infra/logger";
import * as analyticsSourceRepo from "#server/repositories/analytics-source.repo";
import * as opportunityRepo from "#server/repositories/search-opportunity.repo";
import { queues } from "#server/workers/queues";

const log = componentLogger("search-opportunities");

/**
 * Asks for a recomputation of one project's page opportunities. At most one
 * job per project waits at a time; a request while one waits is dropped, the
 * job reads the data when it starts.
 */
export async function enqueueProjectSearchOpportunities(
  projectId: number,
  triggeredBy: string,
): Promise<void> {
  try {
    await queues.searchOpportunities.add(
      "search-opportunities-project",
      { projectId, triggeredBy },
      {
        deduplication: { id: `search-opportunities-project-${projectId}` },
      },
    );
  } catch (error) {
    log.warn(
      { err: error, projectId, triggeredBy },
      "failed to enqueue search opportunities",
    );
  }
}

/**
 * The nightly fan-out: one job per project that has an analytics property
 * connected and synced, plus every project that still holds rows, so the job
 * can remove the rows of a project that lost its analytics. The job decides
 * what to do: it leaves a ranking alone while analytics is only temporarily
 * unavailable (reauth, failed sync, backfill) and checks Search Console itself.
 */
export async function enqueueAllProjectSearchOpportunities(
  triggeredBy: string,
): Promise<{ projects: number }> {
  const [synced, withRows] = await Promise.all([
    analyticsSourceRepo.listSyncedConnectedProjects(),
    opportunityRepo.listProjectIdsWithRows(),
  ]);
  const projectIds = new Set([
    ...synced.map((entry) => entry.projectId),
    ...withRows,
  ]);

  for (const projectId of projectIds) {
    await enqueueProjectSearchOpportunities(projectId, triggeredBy);
  }

  return { projects: projectIds.size };
}
