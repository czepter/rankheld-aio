import * as serpKeywordRepo from "#server/repositories/serp-keyword.repo";

/**
 * Relocated from server/utils/serp-volume-pending.ts's
 * `selectPendingVolumeUnits` (Task 5 of the sub-project 4 plan), routed
 * through serp-keyword.repo.ts's own copy of the same query (added by Task
 * 3). Not wired to any endpoint in this task — consumed by the volume-refresh
 * worker, sub-project 5's scope — moved here only because it is one of the
 * small satellites of the serp-keywords module.
 */
export const selectPendingVolumeUnits =
  serpKeywordRepo.selectPendingVolumeUnits;
