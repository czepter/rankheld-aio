import { queues } from "#server/workers/queues";

/** One backfill job per property; the job id keeps a double click to one. */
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
    { priority: 10 },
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
    { priority: 5 },
  );
}
