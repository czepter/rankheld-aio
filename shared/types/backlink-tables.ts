import type { BacklinkTableName } from "../utils/backlink-table-limits";
import type { CostEstimate } from "../utils/cost-estimate";
import type { ResearchScope } from "../utils/research-target";

import type { BacklinkTargetSummary } from "./backlinks";
import type { DomainSort, NumberRange } from "./domain-research";

/**
 * The three backlink tables (RANKH-55): single links, referring domains and
 * the most linked pages. Every missing value is `null`, never 0.
 */

export const BACKLINK_LINK_SORT_KEYS = [
  "firstSeen",
  "sourceDomainRank",
  "linkAuthority",
  "spamScore",
] as const;
export type BacklinkLinkSortKey = (typeof BACKLINK_LINK_SORT_KEYS)[number];

export const BACKLINK_DOMAIN_SORT_KEYS = [
  "rank",
  "backlinks",
  "firstSeen",
  "spamScore",
] as const;
export type BacklinkDomainSortKey = (typeof BACKLINK_DOMAIN_SORT_KEYS)[number];

export const BACKLINK_PAGE_SORT_KEYS = [
  "backlinks",
  "referringDomains",
  "rank",
] as const;
export type BacklinkPageSortKey = (typeof BACKLINK_PAGE_SORT_KEYS)[number];

/** "Eine je Domain" is the strongest link of each linking domain, "Alle Links" every link. */
export const BACKLINK_LINK_MODES = ["one_per_domain", "all"] as const;
export type BacklinkLinkMode = (typeof BACKLINK_LINK_MODES)[number];

export const BACKLINK_FOLLOW_FILTERS = ["both", "follow", "nofollow"] as const;
export type BacklinkFollowFilter = (typeof BACKLINK_FOLLOW_FILTERS)[number];

export type BacklinkLinkFilters = {
  /** The source address must contain every term (up to 10). */
  include?: string[];
  /** The source address must contain none of the terms (up to 10). */
  exclude?: string[];
  sourceDomainRank?: NumberRange;
  linkAuthority?: NumberRange;
  spamScore?: NumberRange;
  follow?: BacklinkFollowFilter;
  /** "Verlorene ausblenden". */
  hideLost?: boolean;
  /** "Defekte ausblenden". */
  hideBroken?: boolean;
};

export type BacklinkDomainFilters = {
  include?: string[];
  exclude?: string[];
  rank?: NumberRange;
  backlinks?: NumberRange;
  spamScore?: NumberRange;
};

export type BacklinkPageFilters = {
  /** The page address contains this text. */
  search?: string;
  backlinks?: NumberRange;
  /** "Nur defekte Seiten": the provider last saw status 4xx or 5xx. */
  onlyBroken?: boolean;
};

/**
 * What every table route takes besides its own fields (RANKH-55). The sort key
 * and the mode are checked against the table's own lists by the service, so a
 * route and an MCP tool can pass what they were given.
 */
export type BacklinkTableInput<Filters> = {
  target: string;
  scope?: ResearchScope;
  includeSpam?: boolean;
  sort?: DomainSort<string>;
  filters?: Filters;
  page?: number;
  pageSize?: number;
};

export type BacklinkLinksInput = BacklinkTableInput<BacklinkLinkFilters> & {
  mode?: string;
  /** Only the links of this linking host (the expansion of a link row). */
  sourceDomain?: string;
  /** Only the links of this referring domain and every host below it (the jump from the domains table). Not with `sourceDomain`. */
  sourceRootDomain?: string;
};

export type BacklinkDomainsInput = BacklinkTableInput<BacklinkDomainFilters>;

export type BacklinkPagesInput = BacklinkTableInput<BacklinkPageFilters>;

/** Any of the three: the filters are checked against the named table. */
export type BacklinkAnyTableInput = BacklinkTableInput<unknown> & {
  mode?: string;
  sourceDomain?: string;
  sourceRootDomain?: string;
};

export type BacklinkLinkRow = {
  /** Address of the linking page. Foreign text: shown as text, a link only when `http(s)`. */
  sourceUrl: string | null;
  /** The address was too long to keep: it ends in "…" and is not a link. */
  sourceUrlCut: boolean;
  sourceTitle: string | null;
  /** The linking domain as the provider wrote it. */
  sourceDomain: string | null;
  /** The same domain in its ASCII form: what a `sourceDomain` request sends. */
  sourceDomainKey: string | null;
  targetUrl: string | null;
  targetUrlCut: boolean;
  anchor: string | null;
  /** `null` when the provider did not say. */
  nofollow: boolean | null;
  /** Attributes of the link (`nofollow`, `ugc`, `sponsored`, ...). */
  rel: string[];
  isNew: boolean | null;
  isLost: boolean | null;
  isBroken: boolean | null;
  /** Times the source page links to the target ("mehrfach" above 1). */
  linksCount: number | null;
  /** Links of the whole linking domain: the "Alle 14 Links dieser Domain" of the mode one per domain. */
  domainLinks: number | null;
  /** The provider's rank of the linking page. */
  linkAuthority: number | null;
  sourceDomainRank: number | null;
  spamScore: number | null;
  /** The provider's rank of the link itself. */
  linkRank: number | null;
  /** ISO 8601 with a `Z` zone. */
  firstSeen: string | null;
  lastSeen: string | null;
};

export type BacklinkDomainRow = {
  domain: string | null;
  /** The domain in its ASCII form: what the Links tab filters by. */
  domainKey: string | null;
  backlinks: number | null;
  referringPages: number | null;
  rank: number | null;
  spamScore: number | null;
  firstSeen: string | null;
  brokenBacklinks: number | null;
  brokenPages: number | null;
};

export type BacklinkPageRow = {
  url: string | null;
  /** The address was too long to keep: it ends in "…" and is not a link. */
  urlCut: boolean;
  /** HTTP status as the provider last saw the page. */
  providerStatus: number | null;
  backlinks: number | null;
  referringDomains: number | null;
  rank: number | null;
  brokenBacklinks: number | null;
  firstSeen: string | null;
};

/**
 * One page of a table. `costUsd` is what the project was charged for this
 * answer; null where the instance hides amounts from owners.
 */
export type BacklinkTablePage<Row> = {
  target: BacklinkTargetSummary;
  rows: Row[];
  /** Rows the filter matches at the provider; null when the answer has no count. */
  total: number | null;
  page: number;
  pageSize: number;
  /** Highest page the provider's offset limit allows at this size. */
  maxPage: number;
  /** Links with a high spam score are left out. */
  spamFiltered: boolean;
  costUsd: number | null;
  cached: boolean;
  /** When this page was fetched; every page keeps its own date. */
  fetchedAt: string;
  /** This page is past its cache time: loading it again pays again. */
  stale: boolean;
  searchCuid: string | null;
};

export type BacklinkLinksResult = BacklinkTablePage<BacklinkLinkRow> & {
  mode: BacklinkLinkMode;
  sourceDomain: string | null;
  sourceRootDomain: string | null;
};
export type BacklinkDomainsResult = BacklinkTablePage<BacklinkDomainRow>;
export type BacklinkPagesResult = BacklinkTablePage<BacklinkPageRow> & {
  /** The target is the project's own domain: the fix list is available. */
  isOwnDomain: boolean;
};

/** Tables of the export: the three tables and the fix list of the own domain. */
export const BACKLINK_EXPORT_TABLES = [
  "links",
  "referring_domains",
  "pages",
  "broken_pages",
] as const;
export type BacklinkExportTable = (typeof BACKLINK_EXPORT_TABLES)[number];

export const BACKLINK_TABLE_ESTIMATE_KINDS = [
  "links",
  "referring_domains",
  "pages",
  "load_all",
] as const;
export type BacklinkTableEstimateKind =
  (typeof BACKLINK_TABLE_ESTIMATE_KINDS)[number];

/** The price of "Alle laden": every block, a cached one at 0. */
export type BacklinkLoadAllEstimate = CostEstimate & {
  cached: boolean;
  table: BacklinkExportTable;
  /** Rows the run reads: what the user confirmed, cut at the cap and at what the offset limit reaches. */
  rows: number;
  blocks: number;
  /** Blocks the cache already holds. */
  cachedBlocks: number;
  /** The filtered set is larger than what the run reads: narrow the filter. */
  cut: boolean;
  /** Why it is cut: the cap of the export or the provider's offset limit. */
  cutReason: "row_cap" | "offset_limit" | null;
};

/**
 * What the history keeps of a view: the table last shown with its mode, sort,
 * filters, spam switch and page size. Outside the identity of the search, so
 * reopening shows exactly what was paid for (the same request is a cache hit).
 * An entry without a view is the overview.
 */
export type BacklinkSearchView = {
  tab: "overview" | BacklinkTableName;
  mode?: BacklinkLinkMode;
  sourceDomain?: string;
  sourceRootDomain?: string;
  sort?: DomainSort<string>;
  filters?: BacklinkLinkFilters | BacklinkDomainFilters | BacklinkPageFilters;
  includeSpam: boolean;
  pageSize?: number;
};

/** Why a run of "Alle laden" stopped before it was complete. */
export type BacklinkLoadStop = {
  /** Public code of the failure: `spend_limit_reached`, `cost_above_max`, `provider_failed`, `no_next_token`, ... */
  code: string;
  /** Block that did not load, from 1. */
  block: number;
};
