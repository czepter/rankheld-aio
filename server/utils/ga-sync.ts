import { queues } from "#server/workers/queues";

/**
 * The job id carries the minute, so a double click makes one job. A finished
 * job stays in the queue's history for days, so a fixed id would make every
 * later backfill of the property (a reconnect, a retry) a no-op.
 */
function minuteBucket(now: Date = new Date()) {
  return Math.floor(now.getTime() / 60_000);
}

/** Long enough for the run that asks for a refetch to release its lock. */
export const GA_REFETCH_DELAY_MS = 30_000;

export async function enqueueGaBackfill(args: {
  analyticsSourceId: number;
  projectId: number;
  /**
   * Queued by a running sync of the same property. It needs an id of its own,
   * as the one of this minute can be used up, and it has to start after the
   * lock is free.
   */
  refetch?: boolean;
}) {
  await queues.gaBackfill.add(
    `ga-backfill-${args.analyticsSourceId}`,
    {
      analyticsSourceId: args.analyticsSourceId,
      projectId: args.projectId,
    },
    // Ordering, not policy: onboarding outranks the routine nightly run.
    {
      priority: 10,
      ...(args.refetch
        ? {
            jobId: `ga-backfill-${args.analyticsSourceId}-refetch-${Date.now()}`,
            delay: GA_REFETCH_DELAY_MS,
          }
        : {
            jobId: `ga-backfill-${args.analyticsSourceId}-${minuteBucket()}`,
          }),
    },
  );
}

export async function enqueueGaIncremental(args: {
  analyticsSourceId: number;
  projectId: number;
  triggeredBy?: string;
}) {
  await queues.gaIncremental.add(
    `ga-incremental-${args.analyticsSourceId}`,
    {
      analyticsSourceId: args.analyticsSourceId,
      projectId: args.projectId,
      triggeredBy: args.triggeredBy,
    },
    {
      priority: 5,
      jobId: `ga-incremental-${args.analyticsSourceId}-manual-${minuteBucket()}`,
    },
  );
}
