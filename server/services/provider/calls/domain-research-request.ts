import type {
  DomainKeywordFilters,
  DomainKeywordSortKey,
  DomainPageFilters,
  DomainPageSortKey,
  DomainSort,
  NumberRange,
} from "~~/shared/types/domain-research";
import {
  normalizeSearchText,
  normalizeTerms,
} from "~~/shared/utils/domain-research-filters";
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

export { normalizeTerms };

/** `_` and `\` are wildcards of a like pattern too; `%` is already gone from a term. UNVERIFIED: the escape. */
function escapeLike(term: string): string {
  return term.replace(/[\\_]/g, "\\$&");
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

/** A space, a `%` and everything outside ASCII, as an address holds it. */
function encodeAddressText(text: string): string {
  return text.replace(/[^\x21-\x24\x26-\x7e]/gu, (char) =>
    encodeURIComponent(char),
  );
}

/**
 * The regular expression of the address search. The match is case-sensitive at
 * the provider, so it starts with `(?i)`, and an address is held percent-encoded
 * or as typed: `über`, `%C3%BCber` and `Über` all find `/über-uns` however the
 * provider writes it. `%` is kept (it is only a wildcard of `like`). Null for a
 * blank text.
 */
export function addressSearchPattern(
  search: string | undefined,
): string | null {
  const typed = (search ?? "").trim();
  if (typed === "") return null;
  let decoded = typed;
  try {
    decoded = decodeURIComponent(typed);
  } catch {
    // a lone % stays as it is
  }
  const variants = [
    ...new Set([typed, decoded, encodeAddressText(decoded)]),
  ].sort();
  const body = variants.map(escapeRegex).join("|");
  return variants.length === 1 ? `(?i)${body}` : `(?i)(?:${body})`;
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
  offset?: number,
): { limit: number; offset: number } {
  const size = Math.min(
    DOMAIN_RESEARCH_PRICES.maxRowsPerRequest,
    Math.max(1, Math.trunc(pageSize)),
  );
  return {
    limit: size,
    offset:
      offset !== undefined
        ? Math.max(0, Math.trunc(offset))
        : (Math.max(1, Math.trunc(page)) - 1) * size,
  };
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
  /**
   * First row of the request. Overrides the offset that `page` and `pageSize`
   * give: the keyword gap (RANKH-53) loads a list in blocks whose last block
   * is shorter than the others, which a page number cannot express.
   */
  offset?: number;
  /**
   * A second sort rule on the keyword, so rows of equal traffic keep one order
   * and the blocks of a list read with `offset` neither lose nor repeat a row.
   * Off by default: it changes the request, and with it the cache key.
   */
  stableOrder?: boolean;
};

/** The filters of the keywords table, in a fixed order so equal requests share a cache row. */
function keywordConditions(p: RankedKeywordsParams): Condition[] {
  const f = DOMAIN_FIELD_PATHS.keywords;
  const filters = p.filters ?? {};
  const conditions: Condition[] = [];
  const pattern = scopeAddressPattern(p.target);
  if (pattern !== null) conditions.push([f.url, "regex", pattern]);
  for (const term of normalizeTerms(filters.include)) {
    conditions.push([f.keyword, "ilike", `%${escapeLike(term)}%`]);
  }
  for (const term of normalizeTerms(filters.exclude)) {
    conditions.push([f.keyword, "not_ilike", `%${escapeLike(term)}%`]);
  }
  const search = normalizeSearchText(p.search);
  if (search !== "") {
    conditions.push([f.keyword, "ilike", `%${escapeLike(search)}%`]);
  }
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
    order_by: [
      `${KEYWORD_SORT_FIELD[sort.key]},${sort.dir}`,
      ...(p.stableOrder ? [`${DOMAIN_FIELD_PATHS.keywords.keyword},asc`] : []),
    ],
    ...paging(p.page, p.pageSize, p.offset),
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
  // This endpoint has no `like`: contains is a regular expression (partial match).
  const search = addressSearchPattern(p.search);
  if (search !== null) conditions.push([f.url, "regex", search]);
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

/**
 * The longest value of a condition of a request, in characters. The service
 * refuses a request above `maxConditionValueLength` before any call: a scope
 * path of 2,000 characters would otherwise be a provider error at best.
 */
export function longestConditionValue(request: {
  filters?: unknown[];
}): number {
  const filters = request.filters ?? [];
  // One condition is sent as it is, several as `[a, "and", b]`.
  const parts = typeof filters[0] === "string" ? [filters] : filters;
  let longest = 0;
  for (const part of parts) {
    if (!Array.isArray(part)) continue;
    const value = part[2];
    if (typeof value === "string") longest = Math.max(longest, value.length);
  }
  return longest;
}

export type { LabsRequest };
