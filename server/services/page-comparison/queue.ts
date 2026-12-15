/** The BullMQ side of a comparison: one job per comparison, named after it. */

const ALIVE = new Set([
  "waiting",
  "waiting-children",
  "prioritized",
  "delayed",
  "active",
  "paused",
]);

const jobId = (comparisonId: number) => `page-comparison-${comparisonId}`;

async function comparisonQueue() {
  const { queues } = await import("#server/workers/queues");
  return queues.pageComparison;
}

export async function enqueuePageComparison(
  comparisonId: number,
  projectId: number,
): Promise<void> {
  const queue = await comparisonQueue();
  await queue.add(
    "run",
    { comparisonId, projectId },
    { jobId: jobId(comparisonId) },
  );
}

export async function hasComparisonJob(comparisonId: number): Promise<boolean> {
  const queue = await comparisonQueue();
  const job = await queue.getJob(jobId(comparisonId));
  return !!job && ALIVE.has(await job.getState());
}
