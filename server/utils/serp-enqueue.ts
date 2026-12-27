import { filterUnitsNeedingFirstMeasurement } from "#server/services/serp/first-measurement";
import { queues } from "#server/workers/queues";
import { componentLogger } from "#server/infra/logger";

const log = componentLogger("serpEnqueue");

export type FirstMeasurementOptions = {
  /**
   * Project that just started tracking these units. When set, shared units that
   * already have a complete or short-list measurement today (UTC) at
   * `>= serpDepthOfProject(projectId)` are skipped before queuing and re-checked
   * when the worker runs.
   */
  firstMeasurementForProjectId?: number;
};

/**
 * Best-effort enqueue of a first SERP measurement for freshly-created technical
 * units (automatic first measurement on keyword add — no "check now" button, see
 * the DataForSEO spec). Failures (e.g. Redis down in dev) are swallowed so the
 * create request still succeeds; the daily cron picks the unit up regardless.
 */
export async function enqueueSerpFirstMeasurement(
  serpKeywordIds: readonly number[],
  triggeredBy = "keyword-added",
  options: FirstMeasurementOptions = {},
): Promise<void> {
  if (serpKeywordIds.length === 0) return;
  try {
    const idsToMeasure =
      options.firstMeasurementForProjectId !== undefined
        ? await filterUnitsNeedingFirstMeasurement(
            options.firstMeasurementForProjectId,
            serpKeywordIds,
          )
        : [...serpKeywordIds];
    if (idsToMeasure.length === 0) return;

    await queues.serpEnqueue.add(`serp-first-${Date.now()}`, {
      serpKeywordIds: idsToMeasure,
      triggeredBy,
      ...(options.firstMeasurementForProjectId !== undefined
        ? {
            firstMeasurementForProjectId: options.firstMeasurementForProjectId,
          }
        : {}),
    });
  } catch (error) {
    log.error({ err: error }, "failed to enqueue the first SERP measurement");
  }
}
