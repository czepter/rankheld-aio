import type { CostCeiling } from "#server/services/spend/owner-amounts";
import {
  assertCleanText,
  badRequest,
  type BacklinkResolved,
} from "#server/services/backlinks/input";
import {
  fetchBacklinkDomains,
  fetchBacklinkLinks,
  fetchBacklinkPages,
} from "#server/services/provider/calls/backlink-tables";
import type { BacklinkTableAnswer } from "#server/services/provider/calls/backlink-tables-parse";
import {
  buildBacklinkDomainsRequest,
  buildBacklinkLinksRequest,
  buildBacklinkPagesRequest,
  type BacklinkDomainsParams,
  type BacklinkLinksParams,
  type BacklinkPagesParams,
} from "#server/services/provider/calls/backlink-tables-request";
import { longestConditionValue } from "#server/services/provider/calls/domain-research-request";
import type {
  ProviderCallContext,
  ProviderCallEstimate,
  ProviderCallOptions,
  ProviderCallResult,
  ProviderPeekOptions,
} from "#server/services/provider/types";
import type { PeekFunction } from "#server/services/provider/calls";
import {
  BACKLINK_DOMAIN_SORT_KEYS,
  BACKLINK_FOLLOW_FILTERS,
  BACKLINK_LINK_MODES,
  BACKLINK_LINK_SORT_KEYS,
  BACKLINK_PAGE_SORT_KEYS,
  type BacklinkAnyTableInput,
  type BacklinkDomainFilters,
  type BacklinkDomainRow,
  type BacklinkLinkFilters,
  type BacklinkLinkMode,
  type BacklinkLinkRow,
  type BacklinkPageFilters,
  type BacklinkPageRow,
  type BacklinkSearchView,
} from "~~/shared/types/backlink-tables";
import type { DomainSort, NumberRange } from "~~/shared/types/domain-research";
import { BACKLINK_SPAM_THRESHOLD } from "~~/shared/utils/backlink-figures";
import {
  BACKLINK_DEFAULT_PAGE_SIZE,
  BACKLINK_PAGES_SCOPES,
  BACKLINK_TABLE_LIMITS,
  BACKLINK_TABLE_PAGE_SIZES,
  BACKLINK_TABLE_SCOPES,
  maxBacklinkPage,
  type BacklinkTableName,
} from "~~/shared/utils/backlink-table-limits";
import {
  countDomainConditions,
  countLinkConditions,
  countPageConditions,
} from "~~/shared/utils/backlink-table-filters";
import { domainKeyOf } from "~~/shared/utils/domain-key";

/**
 * Everything a backlink table request checks before it may spend money
 * (RANKH-55): scope, sort, filters, their count and length, the page and the
 * provider's offset limit. Every invalid parameter is a 400 with a `code`; no
 * provider call is made for a request this refuses, and an estimate refuses
 * exactly what the call refuses.
 */

export type BacklinkTableCallOptions = CostCeiling;

export type BacklinkTableRow =
  BacklinkLinkRow | BacklinkDomainRow | BacklinkPageRow;
export type BacklinkTableData = BacklinkTableAnswer<BacklinkTableRow>;

/** A window of the provider's rows: `limit` rows from `offset`, or the block after a token. */
export type TableWindow = {
  offset: number;
  limit: number;
  searchAfterToken?: string;
};

/** One table, checked, with the calls of its endpoint. */
export type PreparedTable = {
  table: BacklinkTableName;
  view: BacklinkSearchView;
  /** Rows a page shows. */
  pageSize: number;
  page: number;
  mode: BacklinkLinkMode | null;
  sourceDomain: string | null;
  sourceRootDomain: string | null;
  call(
    ctx: ProviderCallContext,
    window: TableWindow,
    options?: ProviderCallOptions,
  ): Promise<ProviderCallResult<BacklinkTableData>>;
  estimate(
    ctx: ProviderCallContext,
    window: TableWindow,
  ): Promise<ProviderCallEstimate>;
  peek: PeekFunction<TableWindow, BacklinkTableData>;
  /** Whether a retry is held back after a billed failure, so the call would not be sent. */
  blocked(ctx: ProviderCallContext, window: TableWindow): Promise<boolean>;
};

/** The read of one endpoint, addressed by the window of rows. */
function peekAt<P, D>(
  call: { peek: PeekFunction<P, D> },
  at: (window: TableWindow) => P,
): PeekFunction<TableWindow, D> {
  return ((
    ctx: ProviderCallContext,
    window: TableWindow,
    options?: ProviderPeekOptions,
  ) =>
    options
      ? call.peek(ctx, at(window), options)
      : call.peek(ctx, at(window))) as PeekFunction<TableWindow, D>;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function assertTableScope(
  r: Pick<BacklinkResolved, "target">,
  table: BacklinkTableName,
): void {
  const allowed: readonly string[] =
    table === "pages" ? BACKLINK_PAGES_SCOPES : BACKLINK_TABLE_SCOPES;
  if (!allowed.includes(r.target.scope)) {
    throw badRequest(
      "scope_not_supported",
      table === "pages"
        ? "The pages of a domain are not available for a folder or a single address"
        : "The provider does not offer this table for a folder",
      { scope: r.target.scope, table },
    );
  }
}

function checkRange(name: string, range: unknown): void {
  if (range === undefined) return;
  if (!isPlainObject(range)) {
    throw badRequest("invalid_filter", `The ${name} range needs numbers`);
  }
  for (const key of Object.keys(range)) {
    if (key !== "min" && key !== "max") {
      throw badRequest("invalid_filter", `The ${name} range has no ${key}`);
    }
  }
  for (const bound of [range.min, range.max]) {
    if (
      bound !== undefined &&
      !(typeof bound === "number" && Number.isFinite(bound))
    ) {
      throw badRequest("invalid_filter", `The ${name} range needs numbers`);
    }
  }
  const { min, max } = range as NumberRange;
  if (min !== undefined && max !== undefined && min > max) {
    throw badRequest(
      "invalid_filter",
      `The ${name} range has a minimum above its maximum`,
    );
  }
}

function checkTerms(name: string, terms: unknown): void {
  if (terms === undefined) return;
  if (!Array.isArray(terms)) {
    throw badRequest("invalid_filter", `The ${name} terms are not a list`);
  }
  if (terms.length > BACKLINK_TABLE_LIMITS.maxTermsPerSide) {
    throw badRequest(
      "invalid_filter",
      `At most ${BACKLINK_TABLE_LIMITS.maxTermsPerSide} ${name} terms`,
    );
  }
  for (const term of terms) {
    if (typeof term !== "string") {
      throw badRequest("invalid_filter", `A ${name} term is not text`);
    }
    if (term.length > BACKLINK_TABLE_LIMITS.maxTermLength) {
      throw badRequest("invalid_filter", `A ${name} term is too long`);
    }
    assertCleanText(term, `${name} term`);
  }
}

function checkFlag(name: string, value: unknown): void {
  if (value !== undefined && typeof value !== "boolean") {
    throw badRequest("invalid_filter", `The ${name} switch is true or false`);
  }
}

function checkFilterKeys(
  filters: Record<string, unknown>,
  allowed: readonly string[],
  table: string,
): void {
  for (const key of Object.keys(filters)) {
    if (!allowed.includes(key)) {
      throw badRequest(
        "invalid_filter",
        `The ${table} table has no ${key} filter`,
      );
    }
  }
}

function filtersObject(value: unknown): Record<string, unknown> {
  if (value === undefined) return {};
  if (!isPlainObject(value)) {
    throw badRequest("invalid_filter", "The filters are not an object");
  }
  return value;
}

function checkSort(
  sort: unknown,
  keys: readonly string[],
  fallback: DomainSort<string>,
): DomainSort<string> {
  if (sort === undefined) return fallback;
  if (
    !isPlainObject(sort) ||
    typeof sort.key !== "string" ||
    !keys.includes(sort.key) ||
    (sort.dir !== "asc" && sort.dir !== "desc")
  ) {
    throw badRequest("invalid_sort", "Unknown sort");
  }
  return { key: sort.key, dir: sort.dir };
}

type Paging = { page: number; pageSize: number; offset: number };

function resolvePaging(
  input: { page?: unknown; pageSize?: unknown },
  defaultPageSize: number = BACKLINK_DEFAULT_PAGE_SIZE,
): Paging {
  const pageSize = input.pageSize ?? defaultPageSize;
  if (
    typeof pageSize !== "number" ||
    !(BACKLINK_TABLE_PAGE_SIZES as readonly number[]).includes(pageSize)
  ) {
    throw badRequest("invalid_page_size", "The page size is 50, 100 or 200");
  }
  const page = input.page ?? 1;
  if (typeof page !== "number" || !Number.isInteger(page) || page < 1) {
    throw badRequest("invalid_page", "Invalid page");
  }
  const maxPage = maxBacklinkPage(pageSize);
  if (page > maxPage) {
    // The provider's offset ends at 20,000: a page beyond it would be refused.
    throw badRequest(
      "page_too_deep",
      `The provider reaches page ${maxPage} at this page size; narrow the filter to see the rest`,
      { maxPage, limit: BACKLINK_TABLE_LIMITS.maxOffset },
    );
  }
  return { page, pageSize, offset: (page - 1) * pageSize };
}

function assertConditionLimits(
  count: number,
  request: { filters?: unknown[] },
): void {
  const limit = BACKLINK_TABLE_LIMITS.maxFilterConditions;
  if (count > limit) {
    throw badRequest(
      "too_many_filters",
      `Too many conditions (${count} of ${limit}). Remove one to apply the filter.`,
      { count, limit },
    );
  }
  // A text or an address too long for the provider's pattern limit is refused here, not by the provider.
  if (longestConditionValue(request) > BACKLINK_TABLE_LIMITS.maxRegexLength) {
    throw badRequest(
      "condition_too_long",
      `A filter is too long (at most ${BACKLINK_TABLE_LIMITS.maxRegexLength} characters)`,
      { limit: BACKLINK_TABLE_LIMITS.maxRegexLength },
    );
  }
}

/** Only what was set, so the history entry stays small. */
function viewOf(
  table: BacklinkTableName,
  r: Pick<BacklinkResolved, "includeSpam">,
  input: {
    mode?: BacklinkLinkMode;
    sourceDomain?: string | null;
    sourceRootDomain?: string;
    sort?: DomainSort<string>;
    filters?: BacklinkSearchView["filters"];
    pageSize: number;
  },
): BacklinkSearchView {
  const view: BacklinkSearchView = { tab: table, includeSpam: r.includeSpam };
  if (input.mode) view.mode = input.mode;
  if (input.sourceDomain) view.sourceDomain = input.sourceDomain;
  if (input.sourceRootDomain) view.sourceRootDomain = input.sourceRootDomain;
  if (input.sort) view.sort = { key: input.sort.key, dir: input.sort.dir };
  if (input.filters && Object.keys(input.filters).length > 0) {
    view.filters = input.filters;
  }
  view.pageSize = input.pageSize;
  return view;
}

// ---------------------------------------------------------------------------
// Links

const LINK_FILTER_KEYS = [
  "include",
  "exclude",
  "sourceDomainRank",
  "linkAuthority",
  "spamScore",
  "follow",
  "hideLost",
  "hideBroken",
];

/** A linking domain in its ASCII form; undefined when none was asked for. */
function linkingDomain(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") {
    throw badRequest("invalid_source_domain", "The linking domain is text");
  }
  assertCleanText(value, "linking domain");
  const key = domainKeyOf(value);
  if (key === null) {
    throw badRequest(
      "invalid_source_domain",
      "The linking domain is not a domain name",
    );
  }
  return key;
}

/** With the spam switch hiding high scores, a minimum at or above the threshold can only buy an empty answer. */
function checkSpamMinimum(
  range: NumberRange | undefined,
  includeSpam: boolean,
): void {
  if (!includeSpam && (range?.min ?? 0) >= BACKLINK_SPAM_THRESHOLD) {
    throw badRequest(
      "invalid_filter",
      `A spam score of ${BACKLINK_SPAM_THRESHOLD} or more is hidden; show spam links to filter for it`,
    );
  }
}

export function prepareLinks(
  r: BacklinkResolved,
  input: BacklinkAnyTableInput,
): PreparedTable {
  assertTableScope(r, "links");
  const requested = input.mode ?? "one_per_domain";
  if (!(BACKLINK_LINK_MODES as readonly unknown[]).includes(requested)) {
    throw badRequest("invalid_mode", "The mode is one_per_domain or all");
  }
  const mode = requested as BacklinkLinkMode;
  const sourceDomain = linkingDomain(input.sourceDomain);
  const sourceRootDomain = linkingDomain(input.sourceRootDomain);
  if (sourceDomain !== undefined && sourceRootDomain !== undefined) {
    throw badRequest(
      "invalid_source_domain",
      "Ask for one linking host or one referring domain, not both",
    );
  }
  const sort = checkSort(input.sort, BACKLINK_LINK_SORT_KEYS, {
    key: "firstSeen",
    dir: "desc",
  }) as BacklinkLinksParams["sort"];

  const raw = filtersObject(input.filters);
  checkFilterKeys(raw, LINK_FILTER_KEYS, "links");
  checkTerms("include", raw.include);
  checkTerms("exclude", raw.exclude);
  checkRange("source domain rank", raw.sourceDomainRank);
  checkRange("link authority", raw.linkAuthority);
  checkRange("spam score", raw.spamScore);
  if (
    raw.follow !== undefined &&
    !(BACKLINK_FOLLOW_FILTERS as readonly unknown[]).includes(raw.follow)
  ) {
    throw badRequest("invalid_filter", "Follow is both, follow or nofollow");
  }
  checkFlag("hide lost", raw.hideLost);
  checkFlag("hide broken", raw.hideBroken);
  const filters = raw as BacklinkLinkFilters;
  checkSpamMinimum(filters.spamScore, r.includeSpam);

  // The expansion of a row loads 50 links at a time by default.
  const paging = resolvePaging(input);
  const base = {
    target: r.requestTarget,
    mode,
    ...(sourceDomain !== undefined ? { sourceDomain } : {}),
    ...(sourceRootDomain !== undefined ? { sourceRootDomain } : {}),
    sort,
    filters,
    includeSpam: r.includeSpam,
  };
  const at = (w: TableWindow): BacklinkLinksParams => ({
    ...base,
    offset: w.offset,
    limit: w.limit,
    ...(w.searchAfterToken !== undefined
      ? { searchAfterToken: w.searchAfterToken }
      : {}),
  });
  assertConditionLimits(
    countLinkConditions(filters, {
      includeSpam: r.includeSpam,
      sourceDomain:
        sourceDomain !== undefined || sourceRootDomain !== undefined,
    }),
    buildBacklinkLinksRequest(at({ offset: 0, limit: paging.pageSize })),
  );
  return {
    table: "links",
    pageSize: paging.pageSize,
    page: paging.page,
    mode,
    sourceDomain: sourceDomain ?? null,
    sourceRootDomain: sourceRootDomain ?? null,
    view: viewOf("links", r, {
      mode,
      sourceDomain,
      sourceRootDomain,
      sort,
      filters,
      pageSize: paging.pageSize,
    }),
    call: (ctx, w, options) => fetchBacklinkLinks(ctx, at(w), options),
    estimate: (ctx, w) => fetchBacklinkLinks.estimate(ctx, at(w)),
    peek: peekAt(fetchBacklinkLinks, at),
    blocked: (ctx, w) => fetchBacklinkLinks.blocked(ctx, at(w)),
  };
}

// ---------------------------------------------------------------------------
// Referring domains

const DOMAIN_FILTER_KEYS = [
  "include",
  "exclude",
  "rank",
  "backlinks",
  "spamScore",
];

export function prepareDomains(
  r: BacklinkResolved,
  input: BacklinkAnyTableInput,
): PreparedTable {
  assertTableScope(r, "referring_domains");
  const sort = checkSort(input.sort, BACKLINK_DOMAIN_SORT_KEYS, {
    key: "rank",
    dir: "desc",
  }) as BacklinkDomainsParams["sort"];
  const raw = filtersObject(input.filters);
  checkFilterKeys(raw, DOMAIN_FILTER_KEYS, "referring domains");
  checkTerms("include", raw.include);
  checkTerms("exclude", raw.exclude);
  checkRange("rank", raw.rank);
  checkRange("backlinks", raw.backlinks);
  checkRange("spam score", raw.spamScore);
  const filters = raw as BacklinkDomainFilters;
  checkSpamMinimum(filters.spamScore, r.includeSpam);
  const paging = resolvePaging(input);
  const base = {
    target: r.requestTarget,
    sort,
    filters,
    includeSpam: r.includeSpam,
  };
  const at = (w: TableWindow): BacklinkDomainsParams => ({
    ...base,
    offset: w.offset,
    limit: w.limit,
  });
  assertConditionLimits(
    countDomainConditions(filters, { includeSpam: r.includeSpam }),
    buildBacklinkDomainsRequest(at({ offset: 0, limit: paging.pageSize })),
  );
  return {
    table: "referring_domains",
    pageSize: paging.pageSize,
    page: paging.page,
    mode: null,
    sourceDomain: null,
    sourceRootDomain: null,
    view: viewOf("referring_domains", r, {
      sort,
      filters,
      pageSize: paging.pageSize,
    }),
    call: (ctx, w, options) => fetchBacklinkDomains(ctx, at(w), options),
    estimate: (ctx, w) => fetchBacklinkDomains.estimate(ctx, at(w)),
    peek: peekAt(fetchBacklinkDomains, at),
    blocked: (ctx, w) => fetchBacklinkDomains.blocked(ctx, at(w)),
  };
}

// ---------------------------------------------------------------------------
// Top pages

const PAGE_FILTER_KEYS = ["search", "backlinks", "onlyBroken"];

export function preparePages(
  r: BacklinkResolved,
  input: BacklinkAnyTableInput,
): PreparedTable {
  assertTableScope(r, "pages");
  const sort = checkSort(input.sort, BACKLINK_PAGE_SORT_KEYS, {
    key: "backlinks",
    dir: "desc",
  }) as BacklinkPagesParams["sort"];
  const raw = filtersObject(input.filters);
  checkFilterKeys(raw, PAGE_FILTER_KEYS, "pages");
  if (raw.search !== undefined) {
    if (typeof raw.search !== "string") {
      throw badRequest("invalid_filter", "The search text is not text");
    }
    if (raw.search.length > BACKLINK_TABLE_LIMITS.maxSearchLength) {
      throw badRequest("invalid_filter", "The search text is too long");
    }
    assertCleanText(raw.search, "search text");
  }
  checkRange("backlinks", raw.backlinks);
  checkFlag("only broken", raw.onlyBroken);
  const filters = raw as BacklinkPageFilters;
  const paging = resolvePaging(input);
  const base = {
    target: r.requestTarget,
    sort,
    filters,
    includeSpam: r.includeSpam,
  };
  const at = (w: TableWindow): BacklinkPagesParams => ({
    ...base,
    offset: w.offset,
    limit: w.limit,
  });
  assertConditionLimits(
    countPageConditions(filters, { includeSpam: r.includeSpam }),
    buildBacklinkPagesRequest(at({ offset: 0, limit: paging.pageSize })),
  );
  return {
    table: "pages",
    pageSize: paging.pageSize,
    page: paging.page,
    mode: null,
    sourceDomain: null,
    sourceRootDomain: null,
    view: viewOf("pages", r, {
      sort,
      filters,
      pageSize: paging.pageSize,
    }),
    call: (ctx, w, options) => fetchBacklinkPages(ctx, at(w), options),
    estimate: (ctx, w) => fetchBacklinkPages.estimate(ctx, at(w)),
    peek: peekAt(fetchBacklinkPages, at),
    blocked: (ctx, w) => fetchBacklinkPages.blocked(ctx, at(w)),
  };
}

export function prepareTable(
  r: BacklinkResolved,
  table: BacklinkTableName,
  input: BacklinkAnyTableInput,
): PreparedTable {
  switch (table) {
    case "links":
      return prepareLinks(r, input);
    case "referring_domains":
      return prepareDomains(r, input);
    case "pages":
      return preparePages(r, input);
    default:
      throw badRequest("invalid_table", "Unknown table");
  }
}

/** The window of rows a page covers (the prepared page unless another is named). */
export function pageWindow(
  prepared: PreparedTable,
  page: number = prepared.page,
): TableWindow {
  return {
    offset: (page - 1) * prepared.pageSize,
    limit: prepared.pageSize,
  };
}
