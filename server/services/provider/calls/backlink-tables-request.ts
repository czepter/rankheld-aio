import { domainToASCII, domainToUnicode } from "node:url";

import type {
  BacklinkDomainFilters,
  BacklinkDomainSortKey,
  BacklinkLinkFilters,
  BacklinkLinkMode,
  BacklinkLinkSortKey,
  BacklinkPageFilters,
  BacklinkPageSortKey,
} from "~~/shared/types/backlink-tables";
import type { DomainSort, NumberRange } from "~~/shared/types/domain-research";
import { BACKLINK_RANK_SCALE } from "~~/shared/utils/backlink-prices";
import { BACKLINK_SPAM_THRESHOLD } from "~~/shared/utils/backlink-figures";
import {
  normalizeAddressTerms,
  normalizePageSearch,
} from "~~/shared/utils/backlink-table-filters";

import {
  BACKLINK_SPAM_FIELD,
  backlinkTargetString,
  spamFilter,
  type BacklinkRequestTarget,
} from "./backlinks-request";
import { addressSearchPattern } from "./domain-research-request";

/**
 * What a request of the three backlink table calls looks like on the wire
 * (RANKH-55). Pure, so the mapping of filters, sorts and paging is tested
 * without a database.
 *
 * **Sorting, filtering and paging happen at the provider.** One page of one
 * filter and sort combination is one request and one cache row; nothing here
 * filters rows after the answer.
 *
 * Field names are the ones of the provider's filter catalogue
 * (https://docs.dataforseo.com/v3/backlinks/filters/, version 0.1.20240801,
 * read 2026-12-12) and the endpoint pages; `order_by` takes "the same values
 * as in the filters array". Never exercised against a live account
 * (UNVERIFIED). A wrong name would surface as a provider error (not billed) or
 * an empty answer, never as a wrong charge, because the ledger records what the
 * provider reports.
 *
 * Every `regex` is a PARTIAL match at the provider (RE2, the docs do not say
 * otherwise): a "contains" pattern is meant that way, whole values use `=` or
 * an anchored `^…$`.
 *
 * **Every order is total.** Sort values such as a rank from 0 to 100 tie in
 * their thousands, and rows that tie may come back in any order, so pages and
 * blocks would repeat some rows and lose others. The address (or the domain) of
 * a row is always the tie-breaker.
 */

export const BACKLINK_TABLE_FIELDS = {
  /** `backlinks/backlinks`. */
  links: {
    domainFrom: "domain_from",
    urlFrom: "url_from",
    dofollow: "dofollow",
    isBroken: "is_broken",
    urlTo: "url_to",
    spamScore: "backlink_spam_score",
    linkAuthority: "page_from_rank",
    sourceDomainRank: "domain_from_rank",
    firstSeen: "first_seen",
  },
  /** `backlinks/referring_domains`. */
  domains: {
    domain: "domain",
    rank: "rank",
    backlinks: "backlinks",
    firstSeen: "first_seen",
    spamScore: "backlinks_spam_score",
  },
  /** `backlinks/domain_pages`: the only pages endpoint with the HTTP status of the page. */
  pages: {
    page: "page",
    status: "status_code",
    backlinks: "page_summary.backlinks",
    referringDomains: "page_summary.referring_domains",
    rank: "page_summary.rank",
  },
} as const;

export const BACKLINKS_LINKS_PATH = "/v3/backlinks/backlinks/live";
export const BACKLINKS_DOMAINS_PATH = "/v3/backlinks/referring_domains/live";
export const BACKLINKS_PAGES_PATH = "/v3/backlinks/domain_pages/live";

/** A page is "defekt" from this HTTP status on (4xx and 5xx; no status is above 599). */
export const BACKLINK_BROKEN_FROM_STATUS = 400;

type Condition = unknown[];

function escapeRegexText(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * The term with each international name in its `xn--` form, or null when there
 * is none. Only whole labels convert: a part of a label has no such form, so
 * "müll" does not find `xn--mller-kva.de`.
 */
function asciiForm(term: string): string | null {
  let changed = false;
  const out = term.replace(/[\p{L}\p{M}\p{N}.-]+/gu, (part) => {
    if (!/[\u{80}-\u{10FFFF}]/u.test(part)) return part;
    const ascii = domainToASCII(part);
    if (ascii === "") return part;
    changed = true;
    return ascii;
  });
  return changed ? out : null;
}

function spellings(term: string): string[] {
  const ascii = asciiForm(term);
  return ascii === null ? [term] : [term, ascii];
}

/** Alternatives that match inside a domain name, as text. */
function domainAlternatives(term: string): string[] {
  return spellings(term).map(escapeRegexText);
}

/** Alternatives that match inside an address: as typed, percent-encoded and `xn--`. */
function addressAlternatives(term: string): string[] {
  // `addressSearchPattern` starts with `(?i)`, which the joined pattern carries once.
  return spellings(term).map((s) => addressSearchPattern(s)!.slice(4));
}

/** Any of the alternatives, case-insensitive: one condition however many there are. */
function anyOfPattern(alternatives: string[]): string {
  return alternatives.length === 1
    ? `(?i)${alternatives[0]}`
    : `(?i)(?:${alternatives.join("|")})`;
}

/**
 * The "contains" and "does not contain" conditions of one field: one per term
 * that must be there, and ONE for all the terms that must not.
 */
function termConditions(
  field: string,
  filters: { include?: string[]; exclude?: string[] },
  alternatives: (term: string) => string[],
): Condition[] {
  const out: Condition[] = normalizeAddressTerms(filters.include).map(
    (term) => [field, "regex", anyOfPattern(alternatives(term))],
  );
  const excluded = normalizeAddressTerms(filters.exclude);
  if (excluded.length > 0) {
    out.push([
      field,
      "not_regex",
      anyOfPattern(excluded.flatMap(alternatives)),
    ]);
  }
  return out;
}

/** `[a, "and", b, "and", c]`; a single condition stays as it is; none is undefined. */
export function allOf(conditions: Condition[]): unknown[] | undefined {
  if (conditions.length === 0) return undefined;
  if (conditions.length === 1) return conditions[0];
  return conditions.flatMap((condition, i) =>
    i === 0 ? [condition] : ["and", condition],
  );
}

/** Conditions in a `filters` array as `allOf` builds it. */
export function countRequestConditions(filters: unknown[] | undefined): number {
  if (!filters || filters.length === 0) return 0;
  return typeof filters[0] === "string"
    ? 1
    : filters.filter((part) => Array.isArray(part)).length;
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

/** The chosen sort, then the fields that tell rows with the same value apart (3 rules at most). */
function orderBy(
  field: string,
  dir: "asc" | "desc",
  ...ties: string[]
): string[] {
  return [`${field},${dir}`, ...ties.map((tie) => `${tie},asc`)];
}

/** The name as typed and as an international name (what the provider may hold). */
export function sourceDomainVariants(domainKey: string): string[] {
  const unicode = domainToUnicode(domainKey);
  return [...new Set([domainKey, unicode === "" ? domainKey : unicode])];
}

/**
 * The domain and every host below it, as one anchored condition. A referring
 * domain is a main domain (`example.com` counts `blog.example.com`), while a
 * link's `domain_from` is its host.
 */
export function rootDomainPattern(domainKey: string): string {
  const names = sourceDomainVariants(domainKey).map(escapeRegexText);
  return `(?i)^(?:.+\\.)?(?:${names.join("|")})$`;
}

// ---------------------------------------------------------------------------
// Links (`backlinks/backlinks`)

export type BacklinkLinksParams = {
  target: BacklinkRequestTarget;
  mode: BacklinkLinkMode;
  /** The linking host in its ASCII form (the expansion of a row); the request also names its international spelling. */
  sourceDomain?: string;
  /** A referring (main) domain in its ASCII form: its links and those of every host below it. */
  sourceRootDomain?: string;
  sort: DomainSort<BacklinkLinkSortKey>;
  filters: BacklinkLinkFilters;
  includeSpam: boolean;
  offset: number;
  limit: number;
  /** The `search_after_token` of the previous block, past the offset limit. */
  searchAfterToken?: string;
  /** Only links the provider marks as lost, or as new, since its last crawl. */
  change?: "lost" | "new";
};

export type BacklinkLinksRequest = {
  target: string;
  mode: "as_is" | "one_per_domain";
  include_subdomains?: boolean;
  backlinks_status_type: "all" | "live";
  filters?: unknown[];
  order_by: string[];
  limit: number;
  offset: number;
  search_after_token?: string;
  rank_scale: string;
};

const LINK_SORT_FIELD: Record<BacklinkLinkSortKey, string> = {
  firstSeen: BACKLINK_TABLE_FIELDS.links.firstSeen,
  sourceDomainRank: BACKLINK_TABLE_FIELDS.links.sourceDomainRank,
  linkAuthority: BACKLINK_TABLE_FIELDS.links.linkAuthority,
  spamScore: BACKLINK_TABLE_FIELDS.links.spamScore,
};

/** The filters of the Links table, in a fixed order so equal requests share a cache row. */
export function linkConditions(p: BacklinkLinksParams): Condition[] {
  const f = BACKLINK_TABLE_FIELDS.links;
  const filters = p.filters;
  const conditions: Condition[] = [];
  if (p.change === "lost") conditions.push(["is_lost", "=", true]);
  if (p.change === "new") conditions.push(["is_new", "=", true]);
  // The spam switch hides links from a score of 40: one condition.
  if (!p.includeSpam) {
    conditions.push([BACKLINK_SPAM_FIELD, "<", BACKLINK_SPAM_THRESHOLD]);
  }
  if (p.sourceDomain !== undefined) {
    const names = sourceDomainVariants(p.sourceDomain);
    conditions.push(
      names.length === 1
        ? [f.domainFrom, "=", names[0]]
        : [f.domainFrom, "in", names],
    );
  }
  if (p.sourceRootDomain !== undefined) {
    conditions.push([
      f.domainFrom,
      "regex",
      rootDomainPattern(p.sourceRootDomain),
    ]);
  }
  conditions.push(...termConditions(f.urlFrom, filters, addressAlternatives));
  conditions.push(
    ...rangeConditions(f.sourceDomainRank, filters.sourceDomainRank),
    ...rangeConditions(f.linkAuthority, filters.linkAuthority),
    ...rangeConditions(f.spamScore, filters.spamScore),
  );
  if (filters.follow === "follow") conditions.push([f.dofollow, "=", true]);
  if (filters.follow === "nofollow") conditions.push([f.dofollow, "=", false]);
  if (filters.hideBroken === true) conditions.push([f.isBroken, "=", false]);
  return conditions;
}

export function buildBacklinkLinksRequest(
  p: BacklinkLinksParams,
): BacklinkLinksRequest {
  const filters = allOf(linkConditions(p));
  const wide = p.target.scope === "subdomains" || p.target.scope === "domain";
  return {
    target: backlinkTargetString(p.target),
    // The links of one domain are listed one by one.
    mode:
      p.mode === "one_per_domain" &&
      p.sourceDomain === undefined &&
      p.sourceRootDomain === undefined
        ? "one_per_domain"
        : "as_is",
    ...(wide ? { include_subdomains: p.target.scope === "subdomains" } : {}),
    // "Verlorene ausblenden" is the provider's own status type: live links only.
    backlinks_status_type: p.filters.hideLost === true ? "live" : "all",
    ...(filters ? { filters } : {}),
    order_by: orderBy(
      LINK_SORT_FIELD[p.sort.key],
      p.sort.dir,
      BACKLINK_TABLE_FIELDS.links.urlFrom,
      BACKLINK_TABLE_FIELDS.links.urlTo,
    ),
    limit: p.limit,
    offset: p.offset,
    ...(p.searchAfterToken !== undefined
      ? { search_after_token: p.searchAfterToken }
      : {}),
    rank_scale: BACKLINK_RANK_SCALE,
  };
}

// ---------------------------------------------------------------------------
// Referring domains (`backlinks/referring_domains`)

export type BacklinkDomainsParams = {
  target: BacklinkRequestTarget;
  sort: DomainSort<BacklinkDomainSortKey>;
  filters: BacklinkDomainFilters;
  includeSpam: boolean;
  offset: number;
  limit: number;
};

export type BacklinkDomainsRequest = {
  target: string;
  include_subdomains?: boolean;
  filters?: unknown[];
  /** The spam switch narrows the links the figures of a row are counted from. */
  backlinks_filters?: unknown[];
  order_by: string[];
  limit: number;
  offset: number;
  rank_scale: string;
};

const DOMAIN_SORT_FIELD: Record<BacklinkDomainSortKey, string> = {
  rank: BACKLINK_TABLE_FIELDS.domains.rank,
  backlinks: BACKLINK_TABLE_FIELDS.domains.backlinks,
  firstSeen: BACKLINK_TABLE_FIELDS.domains.firstSeen,
  spamScore: BACKLINK_TABLE_FIELDS.domains.spamScore,
};

export function domainConditions(p: BacklinkDomainsParams): Condition[] {
  const f = BACKLINK_TABLE_FIELDS.domains;
  const conditions: Condition[] = termConditions(
    f.domain,
    p.filters,
    domainAlternatives,
  );
  conditions.push(
    ...rangeConditions(f.rank, p.filters.rank),
    ...rangeConditions(f.backlinks, p.filters.backlinks),
    ...rangeConditions(f.spamScore, p.filters.spamScore),
  );
  return conditions;
}

export function buildBacklinkDomainsRequest(
  p: BacklinkDomainsParams,
): BacklinkDomainsRequest {
  const filters = allOf(domainConditions(p));
  const spam = spamFilter(p.includeSpam);
  const wide = p.target.scope === "subdomains" || p.target.scope === "domain";
  return {
    target: backlinkTargetString(p.target),
    ...(wide ? { include_subdomains: p.target.scope === "subdomains" } : {}),
    ...(filters ? { filters } : {}),
    ...(spam ? { backlinks_filters: spam } : {}),
    order_by: orderBy(
      DOMAIN_SORT_FIELD[p.sort.key],
      p.sort.dir,
      BACKLINK_TABLE_FIELDS.domains.domain,
    ),
    limit: p.limit,
    offset: p.offset,
    rank_scale: BACKLINK_RANK_SCALE,
  };
}

// ---------------------------------------------------------------------------
// Top pages (`backlinks/domain_pages`)

export type BacklinkPagesParams = {
  /** A domain or a domain with its subdomains: the endpoint takes no address. */
  target: BacklinkRequestTarget;
  sort: DomainSort<BacklinkPageSortKey>;
  filters: BacklinkPageFilters;
  includeSpam: boolean;
  offset: number;
  limit: number;
};

export type BacklinkPagesRequest = {
  target: string;
  include_subdomains: boolean;
  filters?: unknown[];
  backlinks_filters?: unknown[];
  order_by: string[];
  limit: number;
  offset: number;
  rank_scale: string;
};

const PAGE_SORT_FIELD: Record<BacklinkPageSortKey, string> = {
  backlinks: BACKLINK_TABLE_FIELDS.pages.backlinks,
  referringDomains: BACKLINK_TABLE_FIELDS.pages.referringDomains,
  rank: BACKLINK_TABLE_FIELDS.pages.rank,
};

export function pageConditions(p: BacklinkPagesParams): Condition[] {
  const f = BACKLINK_TABLE_FIELDS.pages;
  const conditions: Condition[] = [
    // Top pages are the pages that have a link; the endpoint lists crawled pages too.
    [f.backlinks, ">=", 1],
  ];
  const search = addressSearchPattern(normalizePageSearch(p.filters.search));
  if (search !== null) conditions.push([f.page, "regex", search]);
  conditions.push(...rangeConditions(f.backlinks, p.filters.backlinks));
  if (p.filters.onlyBroken === true) {
    conditions.push([f.status, ">=", BACKLINK_BROKEN_FROM_STATUS]);
  }
  return conditions;
}

export function buildBacklinkPagesRequest(
  p: BacklinkPagesParams,
): BacklinkPagesRequest {
  const filters = allOf(pageConditions(p));
  const spam = spamFilter(p.includeSpam);
  return {
    target: p.target.host,
    include_subdomains: p.target.scope === "subdomains",
    ...(filters ? { filters } : {}),
    ...(spam ? { backlinks_filters: spam } : {}),
    order_by: orderBy(
      PAGE_SORT_FIELD[p.sort.key],
      p.sort.dir,
      BACKLINK_TABLE_FIELDS.pages.page,
    ),
    limit: p.limit,
    offset: p.offset,
    rank_scale: BACKLINK_RANK_SCALE,
  };
}

/** Conditions a request carries: its `filters` and one for the spam switch's `backlinks_filters`. */
export function requestConditionCount(request: {
  filters?: unknown[];
  backlinks_filters?: unknown[];
}): number {
  return (
    countRequestConditions(request.filters) +
    (request.backlinks_filters ? 1 : 0)
  );
}
