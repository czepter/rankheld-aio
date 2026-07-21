import { queues } from "#server/workers/queues";

/**
 * Best-effort enqueue of a first SERP measurement for freshly-created technical
 * units (automatic first measurement on keyword add — no "check now" button, see
 * the DataForSEO spec). Failures (e.g. Redis down in dev) are swallowed so the
 * create request still succeeds; the daily cron picks the unit up regardless.
 */
export async function enqueueSerpFirstMeasurement(
  serpKeywordIds: readonly number[],
  triggeredBy = "keyword-added",
): Promise<void> {
  if (serpKeywordIds.length === 0) return;
  try {
    await queues.serpEnqueue.add(
      `serp-first-${Date.now()}`,
      { serpKeywordIds: [...serpKeywordIds], triggeredBy },
      {
        attempts: 3,
        backoff: { type: "exponential", delay: 5000 },
        removeOnComplete: true,
      },
    );
  } catch (error) {
    console.error("[serp] Failed to enqueue first measurement:", error);
  }
}
