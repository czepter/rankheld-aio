import type {
  DomainKeywordFilters,
  DomainPageFilters,
  NumberRange,
} from "../types/domain-research";
import type { ResearchScope } from "./research-target";

/** Filters plus the one free-text search of a table. */
export type CountableFilters = (DomainKeywordFilters | DomainPageFilters) & {
  /** Keyword (keywords table) or address (pages table) contains. */
  search?: string;
};

function bounds(range: NumberRange | undefined): number {
  if (!range) return 0;
  let count = 0;
  if (typeof range.min === "number" && Number.isFinite(range.min)) count += 1;
  if (typeof range.max === "number" && Number.isFinite(range.max)) count += 1;
  return count;
}

/**
 * Terms as they are sent: trimmed, lower case, `%` (the provider's wildcard)
 * and line breaks turned into spaces, distinct, sorted. Equal filters share a
 * cache row, and the count of conditions counts what is sent, not what was typed.
 */
export function normalizeTerms(list: readonly string[] | undefined): string[] {
  const out = (list ?? []).map(normalizeSearchText).filter((t) => t !== "");
  return [...new Set(out)].sort();
}

/** The free text of a keyword search, normalised like a term. */
export function normalizeSearchText(search: string | undefined): string {
  return (search ?? "")
    .replaceAll("%", " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** The address search keeps `%`, so only a blank text is no condition there. */
function searchCondition(
  search: string | undefined,
  table: "keywords" | "pages",
): boolean {
  if (table === "pages") return (search ?? "").trim() !== "";
  return normalizeSearchText(search) !== "";
}

/**
 * Conditions a scope adds to a request. `subdomains` is the provider's own
 * target; every narrower scope is a condition on the ranking address and
 * counts against the provider's limit like a filter the user set.
 */
export function scopeConditionCount(scope: ResearchScope): number {
  return scope === "subdomains" ? 0 : 1;
}

/**
 * How many filter conditions a request needs: one per range bound, one per
 * include or exclude term, one for the text search and one for a scope that
 * has to be expressed as a condition. The UI disables "Anwenden" above
 * `LABS_MAX_FILTER_CONDITIONS` and the service answers 400 `too_many_filters`.
 */
export function countFilterConditions(
  filters: CountableFilters | undefined,
  scope: ResearchScope,
  table: "keywords" | "pages" = "keywords",
): number {
  const f = (filters ?? {}) as DomainKeywordFilters &
    DomainPageFilters & { search?: string };
  return (
    normalizeTerms(f.include).length +
    normalizeTerms(f.exclude).length +
    bounds(f.traffic) +
    bounds(f.volume) +
    bounds(f.cpc) +
    bounds(f.difficulty) +
    bounds(f.rank) +
    bounds(f.keywordCount) +
    (searchCondition(f.search, table) ? 1 : 0) +
    scopeConditionCount(scope)
  );
}
