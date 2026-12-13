import type { NumberRange } from "../types/domain-research";
import type {
  BacklinkDomainFilters,
  BacklinkLinkFilters,
  BacklinkPageFilters,
} from "../types/backlink-tables";

/**
 * Filter conditions of the backlink tables, counted the way the provider
 * counts them (RANKH-55, the rule of `countFilterConditions` in RANKH-52):
 * one per range bound, one per distinct term of "contains" and of "does not
 * contain", one for the text search, one per switch that becomes a condition,
 * one for the spam switch while it hides links. The UI disables "Anwenden"
 * above `BACKLINK_TABLE_LIMITS.maxFilterConditions` and names the limit; the
 * service answers 400 `too_many_filters` with the same number. The request
 * builders produce exactly this many conditions (a test holds both together).
 */

function bounds(range: NumberRange | undefined): number {
  if (!range) return 0;
  let count = 0;
  if (typeof range.min === "number" && Number.isFinite(range.min)) count += 1;
  if (typeof range.max === "number" && Number.isFinite(range.max)) count += 1;
  return count;
}

/**
 * Terms of an address or a domain as they are sent: trimmed, lower case,
 * distinct, sorted, blank ones dropped. A `%` is kept: it is part of an
 * address (the terms are matched as text, never as a `like` pattern).
 */
export function normalizeAddressTerms(
  list: readonly string[] | undefined,
): string[] {
  const out = (list ?? [])
    .map((term) => (typeof term === "string" ? term : ""))
    .map((term) => term.replace(/\s+/g, " ").trim().toLowerCase())
    .filter((term) => term !== "");
  return [...new Set(out)].sort();
}

/** The page-address search, trimmed and lower case (the match is case-insensitive, so "Blog" and "blog" are one cache row); blank is no condition. */
export function normalizePageSearch(search: string | undefined): string {
  return typeof search === "string" ? search.trim().toLowerCase() : "";
}

export type BacklinkConditionContext = {
  /** The spam switch is on "hide": one condition (or, on the domain and page tables, one `backlinks_filters` entry counted the same way). */
  includeSpam?: boolean;
};

/** One condition per term that must be there, one for all that must not. */
function termCount(f: { include?: string[]; exclude?: string[] }): number {
  return (
    normalizeAddressTerms(f.include).length +
    (normalizeAddressTerms(f.exclude).length > 0 ? 1 : 0)
  );
}

/** Conditions the Links table needs. `sourceDomain` (a row's expansion) or `sourceRootDomain` is one more. */
export function countLinkConditions(
  filters: BacklinkLinkFilters | undefined,
  context: BacklinkConditionContext & { sourceDomain?: boolean } = {},
): number {
  const f = filters ?? {};
  return (
    termCount(f) +
    bounds(f.sourceDomainRank) +
    bounds(f.linkAuthority) +
    bounds(f.spamScore) +
    (f.follow === "follow" || f.follow === "nofollow" ? 1 : 0) +
    (f.hideBroken === true ? 1 : 0) +
    // "Verlorene ausblenden" is the status type of the request, not a condition.
    (context.sourceDomain ? 1 : 0) +
    (context.includeSpam === true ? 0 : 1)
  );
}

export function countDomainConditions(
  filters: BacklinkDomainFilters | undefined,
  context: BacklinkConditionContext = {},
): number {
  const f = filters ?? {};
  return (
    termCount(f) +
    bounds(f.rank) +
    bounds(f.backlinks) +
    bounds(f.spamScore) +
    (context.includeSpam === true ? 0 : 1)
  );
}

/** Conditions the page table always carries: only pages that have a link. */
export const BACKLINK_PAGES_BASE_CONDITIONS = 1;

export function countPageConditions(
  filters: BacklinkPageFilters | undefined,
  context: BacklinkConditionContext = {},
): number {
  const f = filters ?? {};
  return (
    BACKLINK_PAGES_BASE_CONDITIONS +
    (normalizePageSearch(f.search) !== "" ? 1 : 0) +
    bounds(f.backlinks) +
    (f.onlyBroken === true ? 1 : 0) +
    (context.includeSpam === true ? 0 : 1)
  );
}
