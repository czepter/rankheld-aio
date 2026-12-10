import { componentLogger } from "#server/infra/logger";
import { listAllProjects } from "#server/services/scheduling/fanout";
import { queues } from "#server/workers/queues";

const log = componentLogger("recommendations");

/**
 * Asks for a recomputation of one project's "Maßnahmen". At most one job per
 * project waits at a time: while one waits, further requests are dropped (the
 * job reads the data when it starts, so it sees whatever caused them). While
 * one runs, the latest request is kept and queued behind it, because the run
 * may already have read the data the trigger changed. Best effort: a failure here must never fail the audit,
 * CWV batch, keyword add or sync that triggered it — the daily run catches up.
 */
export async function enqueueProjectRecommendations(
  projectId: number,
  triggeredBy: string,
): Promise<void> {
  try {
    await queues.recommendations.add(
      "recommendations-project",
      { projectId, triggeredBy },
      {
        deduplication: {
          id: `recommendations-project-${projectId}`,
          // A trigger during a run queues one more run after it.
          keepLastIfActive: true,
        },
      },
    );
  } catch (error) {
    log.warn(
      { err: error, projectId, triggeredBy },
      "failed to enqueue recommendations",
    );
  }
}

/** The daily fan-out: one deduplicated job per project. */
export async function enqueueAllProjectRecommendations(
  triggeredBy: string,
): Promise<{ projects: number }> {
  const projects = await listAllProjects();

  for (const project of projects) {
    await enqueueProjectRecommendations(project.id, triggeredBy);
  }

  return { projects: projects.length };
}
