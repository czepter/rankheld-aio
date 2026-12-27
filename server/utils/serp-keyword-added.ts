import { enqueueProjectRecommendations } from "#server/services/recommendations/enqueue";
import type { CreateTrackedKeywordsResult } from "#server/services/serp/keyword-units";
import { enqueueOwnPositionFill } from "#server/utils/serp-own-positions-enqueue";
import { enqueueSerpFirstMeasurement } from "#server/utils/serp-enqueue";
import { enqueueVolumeFirstMeasurement } from "#server/utils/serp-volume-enqueue";

/** What every transport has to trigger after adding tracked keywords. */
export async function afterTrackedKeywordsAdded(
  projectId: number,
  result: CreateTrackedKeywordsResult,
): Promise<void> {
  // Automatic first measurement for newly tracked technical units; shared
  // units already measured today (UTC) at >= this project's depth are skipped.
  await enqueueSerpFirstMeasurement(result.serpKeywordIds, "keyword-added", {
    firstMeasurementForProjectId: projectId,
  });
  await enqueueVolumeFirstMeasurement(result.serpKeywordIds);
  // The units may already hold history, measured for other projects: the
  // project's domain needs its own positions for it.
  if (result.created > 0) await enqueueOwnPositionFill(projectId);
  // A tracked top query ticks "track-top-query" on a card.
  if (result.created > 0) {
    await enqueueProjectRecommendations(projectId, "tracked-keyword-added");
  }
}
