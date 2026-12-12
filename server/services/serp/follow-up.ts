import { componentLogger } from "#server/infra/logger";

const log = componentLogger("serpFollowUp");

/**
 * A run whose batch got no answer (timeout, lost connection) may have been
 * billed, so the run does not go on with the next batch at once: in an outage
 * every batch would time out, be booked and be stamped. The batches it did not
 * try are handed to a delayed follow-up job with their ids written out.
 *
 * The number of follow-ups is capped. A run is the cron job plus at most
 * `MAX_FOLLOW_UPS` follow-ups, so a full outage costs at most
 * `1 + MAX_FOLLOW_UPS` unconfirmed batches a day; what is left is picked up by
 * the next scheduled run.
 */
export const MAX_FOLLOW_UPS = 3;

/** Long enough for a short outage to be over, short enough to finish the same day. */
export const FOLLOW_UP_DELAY_MS = 10 * 60_000;

export type FollowUpQueue = "serp-enqueue" | "serp-volume";

export type FollowUpScheduler = (
  queue: FollowUpQueue,
  serpKeywordIds: number[],
  followUp: number,
) => Promise<void>;

export const scheduleFollowUp: FollowUpScheduler = async (
  queue,
  serpKeywordIds,
  followUp,
) => {
  // Dynamic import: the queue module opens Redis connections on first use.
  const { queues } = await import("#server/workers/queues");
  const target =
    queue === "serp-enqueue" ? queues.serpEnqueue : queues.serpVolume;
  await target.add(
    `${queue}-follow-up-${followUp}-${Date.now()}`,
    { serpKeywordIds, triggeredBy: "follow-up", followUp },
    { delay: FOLLOW_UP_DELAY_MS },
  );
};

export type FollowUpOptions = {
  /** How many follow-ups led to this run; 0 for the scheduled run. */
  followUp?: number;
  scheduler?: FollowUpScheduler;
};

/**
 * Schedules the follow-up for the batches a run did not try. Never throws: the
 * units stay unstamped, so the next scheduled run takes them when this fails.
 * Returns how many units were handed over.
 */
export async function deferToFollowUp(
  queue: FollowUpQueue,
  remainingIds: number[],
  options: FollowUpOptions,
): Promise<number> {
  if (remainingIds.length === 0) return 0;
  const current = options.followUp ?? 0;
  if (current >= MAX_FOLLOW_UPS) {
    log.error(
      { queue, remaining: remainingIds.length, followUp: current },
      "follow-up limit reached; the remaining units wait for the next scheduled run",
    );
    return 0;
  }
  try {
    await (options.scheduler ?? scheduleFollowUp)(
      queue,
      remainingIds,
      current + 1,
    );
    return remainingIds.length;
  } catch (error) {
    log.error(
      { err: error, queue, remaining: remainingIds.length },
      "could not schedule the follow-up; the remaining units wait for the next scheduled run",
    );
    return 0;
  }
}
