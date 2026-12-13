import type { Job } from "bullmq";

import { runKeywordMetricsRefresh } from "#server/services/research/keyword-metrics-refresh";

export type KeywordMetricsRefreshJob = { runId: number; projectId: number };

/**
 * Runs one metric refresh. The run keeps its own progress, so a redelivered
 * job continues instead of starting over.
 */
export async function processKeywordMetricsRefresh(
  job: Job<KeywordMetricsRefreshJob>,
) {
  const run = await runKeywordMetricsRefresh(job.data.runId);
  return run
    ? { status: run.status, done: run.done, failed: run.failed }
    : { status: "skipped" };
}
