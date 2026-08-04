import type { SerpFeatureItem, SerpResultItem } from "~~/shared/types/serp-rankings";

export type MergedRow =
  | { kind: "organic"; sort: number; key: string; item: SerpResultItem }
  | { kind: "feature"; sort: number; key: string; feature: SerpFeatureItem };

/**
 * Interleave organic results with SERP feature blocks in real page order.
 *
 * Organic rows sort by their absolute page position (`rankAbsolute`, falling
 * back to the organic-only `rank` when absolute isn't available). Feature
 * rows sort by the block's own `blockRankAbsolute` when DataForSEO gave us
 * one, tying just above the organic result at that position — so an AI
 * overview at page position 1 lands above organic result 1, and every item
 * from the same block (all its citations/listings) shares that one position
 * instead of scattering across the organic ladder.
 *
 * `blockRankAbsolute` is null on rows measured before it was captured (all
 * data as of this change). Those features have no known page position — NOT
 * falling back to the block-internal `rank` (a citation/listing index, not a
 * page position) is the point, so they're grouped above the entire list
 * instead of claiming a position they don't have.
 *
 * Every row also gets a `key`, unique regardless of how many rows tie on
 * `sort` — the null-`blockRankAbsolute` sentinel above puts every such
 * feature row at the same sort value (currently the common case: it's null
 * on all data captured before that field existed), so the sort value alone
 * cannot double as a Vue `:key`. `key` is namespaced by kind + the row's
 * index within its own source array (`items`/`featureItems`), which is
 * unique by construction; the url/domain suffix is for readability only.
 */
export function mergeSnapshotRows(snapshot: {
  items: readonly SerpResultItem[];
  featureItems: readonly SerpFeatureItem[];
}): MergedRow[] {
  const rows: MergedRow[] = snapshot.items.map((item, index) => ({
    kind: "organic",
    sort: (item.rankAbsolute ?? item.rank) * 2 + 1,
    key: `organic-${index}-${item.url}`,
    item,
  }));

  snapshot.featureItems.forEach((feature, index) => {
    rows.push({
      kind: "feature",
      sort:
        typeof feature.blockRankAbsolute === "number"
          ? feature.blockRankAbsolute * 2
          : -1,
      key: `feature-${index}-${feature.url ?? feature.domain ?? "unknown"}`,
      feature,
    });
  });

  return rows.sort((a, b) => a.sort - b.sort);
}

/**
 * Index of the organic row matching the own domain within `mergedRows`, or
 * -1 if it isn't there. Deliberately NOT derived from `ownRank` (the
 * organic-only rank): once any feature block sorts ahead of the own result,
 * the own row's position in the interleaved list is higher than `ownRank`
 * alone would suggest, so windowing decisions must use this index instead.
 */
export function ownRowIndex(
  mergedRows: readonly MergedRow[],
  isOwnDomain: (domain: string | null | undefined) => boolean,
): number {
  return mergedRows.findIndex(
    (row) => row.kind === "organic" && isOwnDomain(row.item.domain),
  );
}
