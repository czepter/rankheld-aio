import { queues } from "#server/workers/queues";
import { componentLogger } from "#server/infra/logger";

const log = componentLogger("serpVolumeEnqueue");

/**
 * Best-effort enqueue of a first search-volume fetch for freshly-created
 * technical units. The processor's month-guard skips any triple already
 * persisted this month, so re-adds after the first postback lands cost
 * nothing. Failures (e.g. Redis down in dev) are
 * swallowed so the create request still succeeds; the daily cron picks it up.
 */
export async function enqueueVolumeFirstMeasurement(
  serpKeywordIds: readonly number[],
  triggeredBy = "keyword-added",
): Promise<void> {
  if (serpKeywordIds.length === 0) return;
  try {
    await queues.serpVolume.add(`volume-first-${Date.now()}`, {
      serpKeywordIds: [...serpKeywordIds],
      triggeredBy,
    });
  } catch (error) {
    log.error(
      { err: error },
      "failed to enqueue the first search-volume measurement",
    );
  }
}
