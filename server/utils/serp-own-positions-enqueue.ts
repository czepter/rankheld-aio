import { queues } from "#server/workers/queues";
import { componentLogger } from "#server/infra/logger";

const log = componentLogger("serpOwnPositionsEnqueue");

/**
 * Best-effort job that stores the own positions of a project's domain for the
 * stored history of the units it tracks. Call it when a project starts
 * tracking units or changes its domain.
 * A failure (Redis down) is swallowed: the nightly maintenance run fills the
 * gap and readers compute what is not stored yet.
 */
export async function enqueueOwnPositionFill(
  projectId: number,
  triggeredBy = "keyword-added",
): Promise<void> {
  try {
    await queues.serpOwnPositions.add(`own-positions-${Date.now()}`, {
      projectId,
      triggeredBy,
    });
  } catch (error) {
    log.error(
      { err: error, projectId },
      "failed to enqueue the own-position fill",
    );
  }
}
