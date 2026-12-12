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

function terms(list: readonly string[] | undefined): number {
  return (list ?? []).filter((term) => term.trim() !== "").length;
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
): number {
  const f = (filters ?? {}) as DomainKeywordFilters &
    DomainPageFilters & { search?: string };
  return (
    terms(f.include) +
    terms(f.exclude) +
    bounds(f.traffic) +
    bounds(f.volume) +
    bounds(f.cpc) +
    bounds(f.difficulty) +
    bounds(f.rank) +
    bounds(f.keywordCount) +
    (typeof f.search === "string" && f.search.trim() !== "" ? 1 : 0) +
    scopeConditionCount(scope)
  );
}
