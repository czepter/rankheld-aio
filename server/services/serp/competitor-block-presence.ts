import { toFeatureItems } from "./ranking-shapes";

/**
 * Presence of a domain in the similar-sites block (`featureItems` of type
 * `compare_sites`), shared by the competitor board and the competitor detail
 * so the two cannot disagree. It is a value of its own: nothing here feeds an
 * organic number.
 *
 * A measurement is one ranking row (keyword x day). Callers pass the rows of
 * the active tracked keywords inside the selected period; every row counts.
 */

export type CompareSitesPresence = {
  compareSitesDays: number;
  measuredDays: number;
};

export type CompareSitesKeywordPresence = {
  cuid: string;
  keyword: string;
  /** Place inside the block in the newest measurement that had the domain. */
  position: number | null;
  lastSeenDate: string;
  compareSitesDays: number;
  measuredDays: number;
};

type BlockRow = { featureItems?: unknown };

/**
 * Unlike the organic competitor match, which is exact, a subdomain of the
 * tracked domain counts here. `trackedDomain` is already normalised.
 */
export function matchesBlockDomain(
  entryDomain: unknown,
  trackedDomain: string,
): boolean {
  if (!trackedDomain || typeof entryDomain !== "string") return false;
  const domain = entryDomain.toLowerCase().replace(/^www\./, "");
  return domain === trackedDomain || domain.endsWith(`.${trackedDomain}`);
}

/**
 * `null` when the domain is not in this measurement's block. Several entries
 * of the domain are one hit, at the smallest rank any of them carries.
 */
export function blockHit(
  featureItems: unknown,
  trackedDomain: string,
): { position: number | null } | null {
  const matches = toFeatureItems(featureItems).filter(
    (item) =>
      item?.type === "compare_sites" &&
      matchesBlockDomain(item.domain, trackedDomain),
  );
  if (matches.length === 0) return null;

  const ranks = matches
    .map((item) => item.rank)
    .filter((rank): rank is number => typeof rank === "number");
  return { position: ranks.length > 0 ? Math.min(...ranks) : null };
}

export function summarizeCompareSites(
  rows: readonly BlockRow[],
  trackedDomain: string,
): CompareSitesPresence {
  return {
    compareSitesDays: rows.filter(
      (row) => blockHit(row.featureItems, trackedDomain) !== null,
    ).length,
    measuredDays: rows.length,
  };
}

/** Only keywords with at least one hit, in the order the list is shown. */
export function compareSitesByKeyword(
  rows: readonly (BlockRow & { serpKeywordId: number; date: string })[],
  keywords: readonly {
    cuid: string;
    keyword: string;
    serpKeywordId: number;
  }[],
  trackedDomain: string,
): CompareSitesKeywordPresence[] {
  const result: CompareSitesKeywordPresence[] = [];

  for (const keyword of keywords) {
    let measuredDays = 0;
    let compareSitesDays = 0;
    let newest: { date: string; position: number | null } | null = null;

    for (const row of rows) {
      if (row.serpKeywordId !== keyword.serpKeywordId) continue;
      measuredDays += 1;
      const hit = blockHit(row.featureItems, trackedDomain);
      if (!hit) continue;
      compareSitesDays += 1;
      if (!newest || row.date > newest.date) {
        newest = { date: row.date, position: hit.position };
      }
    }

    if (!newest) continue;
    result.push({
      cuid: keyword.cuid,
      keyword: keyword.keyword,
      position: newest.position,
      lastSeenDate: newest.date,
      compareSitesDays,
      measuredDays,
    });
  }

  return result.sort(
    (left, right) =>
      right.compareSitesDays - left.compareSitesDays ||
      comparePositions(left.position, right.position) ||
      left.keyword.localeCompare(right.keyword, "de") ||
      left.cuid.localeCompare(right.cuid),
  );
}

/** Ascending, with an unknown position last. */
function comparePositions(left: number | null, right: number | null): number {
  if (left === right) return 0;
  if (left === null) return 1;
  if (right === null) return -1;
  return left - right;
}
