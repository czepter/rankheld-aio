import type { KeywordRankingDetail } from "~~/shared/types/serp-rankings";
import { findOwnBlockEntry } from "~~/shared/utils/serp-presence";
import { toFeatureItems, toFeatures } from "./ranking-shapes";

/**
 * Pure aggregation of the similar-sites block (`compare_sites`). It reads
 * `features` and `featureItems` only and writes its own fields only: organic
 * positions come from `items` and never see any of this.
 */

/** The stored columns this reads. Both may be missing or malformed. */
type CompareSitesRow = { features?: unknown; featureItems?: unknown };

export type CompareSitesDay = {
  onPage: boolean;
  /** The block's page position, null without a block or when unknown. */
  blockPosition: number | null;
  /** The own spot inside the block, null when not in it. */
  ownPosition: number | null;
};

function readCompareSites(row: CompareSitesRow, domain: string) {
  const blockItems = toFeatureItems(row.featureItems).filter(
    (item) => item.type === "compare_sites",
  );
  const ownEntry = findOwnBlockEntry(blockItems, domain);
  const pagePositions = blockItems
    .map((item) => item.blockRankAbsolute)
    .filter((position): position is number => typeof position === "number");

  const day: CompareSitesDay = {
    onPage:
      toFeatures(row.features).includes("compare_sites") ||
      blockItems.length > 0,
    // The block holding the own entry wins; only without one does the
    // highest block on the page stand for the day.
    blockPosition: ownEntry
      ? (ownEntry.blockRankAbsolute ?? null)
      : pagePositions.length > 0
        ? Math.min(...pagePositions)
        : null,
    ownPosition: ownEntry?.rank ?? null,
  };
  return { day, ownUrl: ownEntry?.url ?? null };
}

export function compareSitesDay(
  row: CompareSitesRow,
  domain: string,
): CompareSitesDay {
  return readCompareSites(row, domain).day;
}

/**
 * Day counts over the selected window's rows, one row per measured day.
 * `latest` comes from the true latest measurement, whatever window is
 * selected.
 */
export function summarizeCompareSites(
  windowRows: readonly CompareSitesRow[],
  latestRow: CompareSitesRow | null | undefined,
  domain: string,
): KeywordRankingDetail["compareSites"] {
  const days = windowRows.map((row) => compareSitesDay(row, domain));
  const latest = latestRow ? readCompareSites(latestRow, domain) : null;

  return {
    measuredDays: windowRows.length,
    onPageDays: days.filter((day) => day.onPage).length,
    ownDays: days.filter((day) => day.ownPosition !== null).length,
    latest: latest?.day.onPage
      ? {
          blockPosition: latest.day.blockPosition,
          ownPosition: latest.day.ownPosition,
          url: latest.ownUrl,
        }
      : null,
  };
}
