import { queues } from "#server/workers/queues";

/**
 * The job id carries the minute, so a double click makes one job. A finished
 * job stays in the queue's history for days, so a fixed id would make every
 * later backfill of the property (a reconnect, a retry) a no-op.
 */
function minuteBucket(now: Date = new Date()) {
  return Math.floor(now.getTime() / 60_000);
}

export async function enqueueGaBackfill(args: {
  projectGaPropertyId: number;
  projectId: number;
}) {
  await queues.gaBackfill.add(
    `ga-backfill-${args.projectGaPropertyId}`,
    {
      projectGaPropertyId: args.projectGaPropertyId,
      projectId: args.projectId,
    },
    // Ordering, not policy: onboarding outranks the routine nightly run.
    {
      priority: 10,
      jobId: `ga-backfill-${args.projectGaPropertyId}-${minuteBucket()}`,
    },
  );
}

export async function enqueueGaIncremental(args: {
  projectGaPropertyId: number;
  projectId: number;
  triggeredBy?: string;
}) {
  await queues.gaIncremental.add(
    `ga-incremental-${args.projectGaPropertyId}`,
    {
      projectGaPropertyId: args.projectGaPropertyId,
      projectId: args.projectId,
      triggeredBy: args.triggeredBy,
    },
    {
      priority: 5,
      jobId: `ga-incremental-${args.projectGaPropertyId}-manual-${minuteBucket()}`,
    },
  );
}
