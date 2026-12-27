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

export type EmptyVolumeUnit = {
  normalizedKeyword: string;
  locationCode: number;
  languageCode: string;
};

/**
 * Persists monthly `searchVolume: null` sentinel rows for units that cannot be
 * fetched from Google Ads (e.g. rejected by `adsAcceptsKeyword`) so
 * `selectPendingVolumeUnits` does not re-select them on every daily run.
 */
export async function recordEmptySearchVolumes(
  units: readonly EmptyVolumeUnit[],
  fetchedAt: Date = new Date(),
): Promise<void> {
  for (const unit of units) {
    await serpKeywordRepo.upsertSearchVolume({
      normalizedKeyword: unit.normalizedKeyword,
      locationCode: unit.locationCode,
      languageCode: unit.languageCode,
      searchVolume: null,
      cpc: null,
      competitionIndex: null,
      competition: null,
      lowTopOfPageBid: null,
      highTopOfPageBid: null,
      monthlySearches: null,
      fetchedAt,
    });
  }
}
