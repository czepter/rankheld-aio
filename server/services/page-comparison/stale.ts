import * as pageRepo from "#server/repositories/page-comparison-page.repo";
import * as comparisonRepo from "#server/repositories/page-comparison.repo";

import { ENQUEUE_GRACE_MS, STALE_RUNNING_MS } from "./limits";
import { hasComparisonJob } from "./queue";

/** Ends comparisons whose job is gone: their pages that never finished fail first, then the run. */
export async function releaseComparisons(
  ids: number[],
  at: Date,
): Promise<number> {
  for (const id of ids) {
    await pageRepo.failUnfinishedPages(id, "internal", at);
  }
  return comparisonRepo.failRunningByIds(ids, at);
}

/**
 * The time net: running comparisons older than STALE_RUNNING_MS fail together
 * with their unfinished pages. One keyword only, or all of them.
 */
export async function failTimedOutComparisons(
  now: Date,
  trackedKeywordId?: number,
): Promise<number> {
  const before = new Date(now.getTime() - STALE_RUNNING_MS);
  const ids =
    trackedKeywordId === undefined
      ? await comparisonRepo.failStaleRunningAll(before, now)
      : await comparisonRepo.failStaleRunning(trackedKeywordId, before, now);
  for (const id of ids) await pageRepo.failUnfinishedPages(id, "internal", now);
  return ids.length;
}

/** A comparison that is only a moment old may not have its job yet. */
export const isPastEnqueueGrace = (createdAt: Date, now: Date) =>
  now.getTime() - createdAt.getTime() >= ENQUEUE_GRACE_MS;

/**
 * Fails every running comparison that has no live job, then, as a net, those
 * older than STALE_RUNNING_MS. A comparison that is only waiting in the queue
 * keeps its job and is left alone, and so does one created a moment ago whose
 * job is about to be added.
 */
export async function failStaleComparisons(
  now: Date = new Date(),
): Promise<{ withoutJob: number; tooOld: number }> {
  const running = await comparisonRepo.listRunning();
  const orphaned: number[] = [];
  for (const row of running) {
    if (!isPastEnqueueGrace(row.createdAt, now)) continue;
    if (!(await hasComparisonJob(row.id))) orphaned.push(row.id);
  }
  const withoutJob = await releaseComparisons(orphaned, now);
  const tooOld = await failTimedOutComparisons(now);
  return { withoutJob, tooOld };
}
