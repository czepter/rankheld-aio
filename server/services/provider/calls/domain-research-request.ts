import type {
  DomainKeywordFilters,
  DomainKeywordSortKey,
  DomainPageFilters,
  DomainPageSortKey,
  DomainSort,
  NumberRange,
} from "~~/shared/types/domain-research";
import { DOMAIN_RESEARCH_PRICES } from "~~/shared/utils/domain-research-prices";
import type { ResearchScope } from "~~/shared/utils/research-target";

/**
 * What a request of the domain research calls looks like on the wire (RANKH-52).
 * Pure, so the mapping of scopes, filters and sorts is tested without a
 * database.
 *
 * **Sorting, filtering and paging happen at the provider.** One page of one
 * filter and sort combination is one request and one cache row; nothing here
 * filters rows after the answer.
 *
 * UNVERIFIED (read from the endpoint docs through a summary, never exercised
 * against a live account): the field paths below, the `regex` operator on
 * addresses, and that a domain target also covers its subdomains. A wrong name
 * would surface as a provider error (not billed) or an empty answer, never as
 * a wrong charge, because the ledger records what the provider reports.
 */

/** Field paths of the provider's answer that filters and sorts name. UNVERIFIED. */
export const DOMAIN_FIELD_PATHS = {
  keywords: {
    keyword: "keyword_data.keyword",
    traffic: "ranked_serp_element.serp_item.etv",
    rank: "ranked_serp_element.serp_item.rank_group",
    volume: "keyword_data.keyword_info.search_volume",
    cpc: "keyword_data.keyword_info.cpc",
    difficulty: "keyword_data.keyword_properties.keyword_difficulty",
    url: "ranked_serp_element.serp_item.url",
  },
  pages: {
    traffic: "metrics.organic.etv",
    keywordCount: "metrics.organic.count",
    url: "page_address",
  },
} as const;

export type DomainRequestTarget = {
  host: string;
  path: string;
  scope: ResearchScope;
};

type Condition = unknown[];

/** Terms: trimmed, lower case, `%` removed (it is the provider's wildcard), distinct, sorted. */
export function normalizeTerms(list: readonly string[] | undefined): string[] {
  const terms = (list ?? [])
    .map((term) =>
      term.replaceAll("%", " ").replace(/\s+/g, " ").trim().toLowerCase(),
    )
    .filter((term) => term !== "");
  return [...new Set(terms)].sort();
}

function normalizeSearch(search: string | undefined): string {
  return (search ?? "")
    .replaceAll("%", " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** The path as the provider may hold it: percent-encoded (what we keep) and as typed. */
function pathVariants(path: string): string[] {
  let decoded = path;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    // a broken escape stays as it is
  }
  return [...new Set([path, decoded])];
}

function pathGroup(path: string): string {
  const variants = pathVariants(path).map(escapeRegex);
  return variants.length === 1 ? variants[0]! : `(?:${variants.join("|")})`;
}

/**
 * The scope as a condition on the ranking address, or null for `subdomains`
 * (the provider's own domain target). The provider's `regex` is a PARTIAL
 * match, so every pattern is anchored with `^` and `$`: without them a folder
 * `/hochzeit/` would also return `/hochzeitsfotos/`, and the url `/blog/post`
 * would return `/blog/post-2`.
 *
 * One expression covers `http` and `https`, with and without `www.`, and no
 * other subdomain. What may follow the path is a separator: `/` (below it),
 * `?` (a query) or `#`.
 */
export function scopeAddressPattern(
  target: DomainRequestTarget,
): string | null {
  const host = `^https?://(www\\.)?${escapeRegex(target.host)}`;
  switch (target.scope) {
    case "subdomains":
      return null;
    case "domain":
      return `${host}([/?#].*)?$`;
    case "folder": {
      const folder = target.path.replace(/\/+$/, "");
      return folder === ""
        ? `${host}([/?#].*)?$`
        : `${host}${pathGroup(folder)}([/?#].*)?$`;
    }
    case "url": {
      const page = target.path.replace(/\/+$/, "");
      // The home page is the host alone or `/`; a query on it is still the home page.
      return page === ""
        ? `${host}/?([?#].*)?$`
        : `${host}${pathGroup(page)}/?([?#].*)?$`;
    }
  }
}

function rangeConditions(
  field: string,
  range: NumberRange | undefined,
): Condition[] {
  const out: Condition[] = [];
  if (range && typeof range.min === "number" && Number.isFinite(range.min)) {
    out.push([field, ">=", range.min]);
  }
  if (range && typeof range.max === "number" && Number.isFinite(range.max)) {
    out.push([field, "<=", range.max]);
  }
  return out;
}

/** `[a, "and", b, "and", c]`; a single condition stays as it is; none is undefined. */
function allOf(conditions: Condition[]): unknown[] | undefined {
  if (conditions.length === 0) return undefined;
  if (conditions.length === 1) return conditions[0];
  return conditions.flatMap((condition, i) =>
    i === 0 ? [condition] : ["and", condition],
  );
}

type LabsRequest = {
  target: string;
  location_code: number;
  language_code: string;
  item_types: string[];
  filters?: unknown[];
  order_by: string[];
  limit: number;
  offset: number;
};

function paging(
  page: number,
  pageSize: number,
): { limit: number; offset: number } {
  const size = Math.min(
    DOMAIN_RESEARCH_PRICES.maxRowsPerRequest,
    Math.max(1, Math.trunc(pageSize)),
  );
  return { limit: size, offset: (Math.max(1, Math.trunc(page)) - 1) * size };
}

export type RankedKeywordsParams = {
  target: DomainRequestTarget;
  locationCode: number;
  languageCode: string;
  sort?: DomainSort<DomainKeywordSortKey>;
  filters?: DomainKeywordFilters;
  /** Keyword contains. */
  search?: string;
  page: number;
  pageSize: number;
};

/** The filters of the keywords table, in a fixed order so equal requests share a cache row. */
function keywordConditions(p: RankedKeywordsParams): Condition[] {
  const f = DOMAIN_FIELD_PATHS.keywords;
  const filters = p.filters ?? {};
  const conditions: Condition[] = [];
  const pattern = scopeAddressPattern(p.target);
  if (pattern !== null) conditions.push([f.url, "regex", pattern]);
  for (const term of normalizeTerms(filters.include)) {
    conditions.push([f.keyword, "ilike", `%${term}%`]);
  }
  for (const term of normalizeTerms(filters.exclude)) {
    conditions.push([f.keyword, "not_ilike", `%${term}%`]);
  }
  const search = normalizeSearch(p.search);
  if (search !== "") conditions.push([f.keyword, "ilike", `%${search}%`]);
  conditions.push(
    ...rangeConditions(f.traffic, filters.traffic),
    ...rangeConditions(f.volume, filters.volume),
    ...rangeConditions(f.cpc, filters.cpc),
    ...rangeConditions(f.difficulty, filters.difficulty),
    ...rangeConditions(f.rank, filters.rank),
  );
  return conditions;
}

const KEYWORD_SORT_FIELD: Record<DomainKeywordSortKey, string> = {
  traffic: DOMAIN_FIELD_PATHS.keywords.traffic,
  rank: DOMAIN_FIELD_PATHS.keywords.rank,
  volume: DOMAIN_FIELD_PATHS.keywords.volume,
  difficulty: DOMAIN_FIELD_PATHS.keywords.difficulty,
  cpc: DOMAIN_FIELD_PATHS.keywords.cpc,
};

/** Conditions the request needs: the cut-off check of the service uses this too. */
export function keywordConditionCount(p: RankedKeywordsParams): number {
  return keywordConditions(p).length;
}

export function buildRankedKeywordsRequest(
  p: RankedKeywordsParams,
): LabsRequest {
  const sort = p.sort ?? { key: "traffic", dir: "desc" };
  const filters = allOf(keywordConditions(p));
  return {
    target: p.target.host,
    location_code: p.locationCode,
    language_code: p.languageCode.trim(),
    item_types: ["organic"],
    ...(filters ? { filters } : {}),
    order_by: [`${KEYWORD_SORT_FIELD[sort.key]},${sort.dir}`],
    ...paging(p.page, p.pageSize),
  };
}

export type RelevantPagesParams = {
  target: DomainRequestTarget;
  locationCode: number;
  languageCode: string;
  sort?: DomainSort<DomainPageSortKey>;
  filters?: DomainPageFilters;
  /** Address contains. */
  search?: string;
  page: number;
  pageSize: number;
};

function pageConditions(p: RelevantPagesParams): Condition[] {
  const f = DOMAIN_FIELD_PATHS.pages;
  const filters = p.filters ?? {};
  const conditions: Condition[] = [];
  const pattern = scopeAddressPattern(p.target);
  if (pattern !== null) conditions.push([f.url, "regex", pattern]);
  const search = normalizeSearch(p.search);
  // This endpoint has no `like`: contains is a regular expression.
  if (search !== "")
    conditions.push([f.url, "regex", `.*${escapeRegex(search)}.*`]);
  conditions.push(
    ...rangeConditions(f.traffic, filters.traffic),
    ...rangeConditions(f.keywordCount, filters.keywordCount),
  );
  return conditions;
}

const PAGE_SORT_FIELD: Record<DomainPageSortKey, string> = {
  traffic: DOMAIN_FIELD_PATHS.pages.traffic,
  keywordCount: DOMAIN_FIELD_PATHS.pages.keywordCount,
};

export function pageConditionCount(p: RelevantPagesParams): number {
  return pageConditions(p).length;
}

export function buildRelevantPagesRequest(p: RelevantPagesParams): LabsRequest {
  const sort = p.sort ?? { key: "traffic", dir: "desc" };
  const filters = allOf(pageConditions(p));
  return {
    target: p.target.host,
    location_code: p.locationCode,
    language_code: p.languageCode.trim(),
    item_types: ["organic"],
    ...(filters ? { filters } : {}),
    order_by: [`${PAGE_SORT_FIELD[sort.key]},${sort.dir}`],
    ...paging(p.page, p.pageSize),
  };
}

export type DomainOverviewParams = {
  host: string;
  locationCode: number;
  languageCode: string;
};

/** The overview is always the host with all its subdomains, one row. */
export function buildDomainOverviewRequest(p: DomainOverviewParams) {
  return {
    target: p.host.trim().toLowerCase(),
    location_code: p.locationCode,
    language_code: p.languageCode.trim(),
    limit: 1,
  };
}

export type { LabsRequest };
