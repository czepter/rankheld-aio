/** The BullMQ side of a run: one job per run, named after it. */

const ALIVE = new Set([
  "waiting",
  "waiting-children",
  "prioritized",
  "delayed",
  "active",
  "paused",
]);

const jobId = (runId: number) => `audit-run-${runId}`;

async function siteAuditQueue() {
  const { queues } = await import("#server/workers/queues");
  return queues.siteAudit;
}

export async function enqueueRun(
  runId: number,
  projectId: number,
): Promise<void> {
  const queue = await siteAuditQueue();
  await queue.add("run", { runId, projectId }, { jobId: jobId(runId) });
}

/** Removes a waiting job; an active one is locked and stays. */
export async function removeRunJob(runId: number): Promise<void> {
  const queue = await siteAuditQueue();
  await queue.remove(jobId(runId));
}

export async function hasRunJob(runId: number): Promise<boolean> {
  const queue = await siteAuditQueue();
  const job = await queue.getJob(jobId(runId));
  return !!job && ALIVE.has(await job.getState());
}

const lighthouseJobId = (id: number) => `audit-lighthouse-${id}`;

/** One Lighthouse measurement of an audit run, by the id of its row. */
export async function enqueueLighthouse(
  lighthouseRunId: number,
  runId: number,
  projectId: number,
): Promise<void> {
  const { queues } = await import("#server/workers/queues");
  await queues.auditLighthouse.add(
    "measure",
    { lighthouseRunId, runId, projectId },
    { jobId: lighthouseJobId(lighthouseRunId) },
  );
}
