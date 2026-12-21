import { amountsVisibleTo } from "#server/services/spend/amounts-visible";
import {
  hidingAmounts,
  shownEstimate,
  agreedCeiling,
  type CostCeiling,
} from "#server/services/spend/owner-amounts";
import type { ShownAmounts } from "~~/shared/utils/cost-estimate";
import * as trackedCompetitorRepo from "#server/repositories/tracked-competitor.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import * as researchSearchRepo from "#server/repositories/research-search.repo";
import type { ProjectRow } from "#server/repositories/project.repo";
import { componentLogger } from "#server/infra/logger";
import type { Actor } from "#server/services/context";
import { ServiceError } from "#server/services/errors";
import { ProviderError } from "#server/services/provider/errors";
import { requireProjectAccess } from "#server/services/projects/access";
import {
  fetchDomainRankOverview,
  fetchRankedKeywords,
  fetchRelevantPages,
} from "#server/services/provider/calls/domain-research";
import {
  buildRankedKeywordsRequest,
  buildRelevantPagesRequest,
  longestConditionValue,
  type RankedKeywordsParams,
  type RelevantPagesParams,
} from "#server/services/provider/calls/domain-research-request";
import type {
  ProviderCallContext,
  ProviderCallEstimate,
} from "#server/services/provider/types";
import type {
  DomainOverviewAnswer,
  RankedKeywordsAnswer,
  RelevantPagesAnswer,
} from "#server/services/provider/calls/domain-research-parse";
import { projectDomain } from "#server/services/serp/constants";
import {
  DOMAIN_KEYWORD_SORT_KEYS,
  DOMAIN_PAGE_SIZES,
  DOMAIN_PAGE_SORT_KEYS,
  type DomainEstimateKind,
  type DomainKeywordFilters,
  type DomainKeywordRow,
  type DomainKeywordSortKey,
  type DomainKeywordsResult,
  type DomainMarket,
  type DomainMarketInput,
  type DomainOverviewResult,
  type DomainPageFilters,
  type DomainPageSize,
  type DomainPageSortKey,
  type DomainPageRow,
  type DomainPagesResult,
  type DomainSearchParams,
  type DomainSearchView,
  type DomainSort,
  type DomainTargetInput,
  type DomainTargetSummary,
  type NumberRange,
} from "~~/shared/types/domain-research";
import { countFilterConditions } from "~~/shared/utils/domain-research-filters";
import {
  DOMAIN_RESEARCH_PRICES,
  LABS_MAX_FILTER_CONDITIONS,
} from "~~/shared/utils/domain-research-prices";
import {
  RESEARCH_TARGET_MESSAGES,
  isHostWithin,
  parseResearchTarget,
  type ResearchTarget,
} from "~~/shared/utils/research-target";
import { decodedText, hasUnsafeText } from "~~/shared/utils/text-safety";
import { normalizeSerpKeyword } from "~~/shared/utils/serp-keyword-normalize";

import { hashSearchIdentity, recordSearch } from "./history";
import { resolveMarket, type ResolvedMarket } from "./market";
import { listSavedKeywordSet } from "./saved-markers";
import { linkSearchAnswers } from "./search-answers";

const log = componentLogger("domainResearch");

/** Kind of the shared research history (`research_searches`). */
export const DOMAIN_RESEARCH_KIND = "domain";

const MAX_PAGE = 10_000;
const MAX_TERMS = 20;
const MAX_TERM_LENGTH = 200;
const MAX_SEARCH_LENGTH = 200;

export type DomainRequestInput = DomainTargetInput & DomainMarketInput;

export type DomainKeywordsInput = DomainRequestInput & {
  /** Checked against the table's sort keys by the service. */
  sort?: DomainSort<string>;
  filters?: DomainKeywordFilters;
  search?: string;
  page?: number;
  pageSize?: number;
};

export type DomainPagesInput = DomainRequestInput & {
  sort?: DomainSort<string>;
  filters?: DomainPageFilters;
  search?: string;
  page?: number;
  pageSize?: number;
};

export type DomainEstimateInput = DomainKeywordsInput &
  DomainPagesInput & { kind: DomainEstimateKind };

export type DomainCallOptions = CostCeiling;

type Resolved = {
  actor: Actor;
  project: ProjectRow;
  ctx: ProviderCallContext;
  target: ResearchTarget;
  market: ResolvedMarket;
};

function invalid(
  code: string,
  message: string,
  extra: Record<string, unknown> = {},
) {
  return new ServiceError(400, message, { code, ...extra });
}

/**
 * Ownership first (404), then the target (400 `invalid_target`), then the
 * market (400), so a foreign project never learns anything from a message. No
 * provider call is made for a target the parser refuses.
 */
async function resolveRequest(
  actor: Actor,
  project: ProjectRow,
  input: DomainRequestInput,
  options: { requireCoverage?: boolean } = {},
): Promise<Resolved> {
  // NUL and lone surrogates are not an address, and Postgres refuses them in
  // the history's JSON after the provider has been paid.
  const typed = typeof input.target === "string" ? input.target : "";
  const parsed = hasUnsafeText(typed.trim())
    ? ({ ok: false, reason: "invalid_domain" } as const)
    : parseResearchTarget(typed, input.scope);
  if (!parsed.ok) {
    throw new ServiceError(400, RESEARCH_TARGET_MESSAGES[parsed.reason], {
      code: "invalid_target",
      reason: parsed.reason,
    });
  }
  const market = await resolveMarket(project, input);
  // A market the provider is known not to cover has no data to sell. A market
  // whose coverage was never synced is not "known": it goes through.
  if (options.requireCoverage !== false && market.coverage === "basic") {
    throw new ServiceError(
      422,
      "The data provider has no domain data for this market",
      { code: "market_not_covered" },
    );
  }
  return {
    actor,
    project,
    ctx: { actor, projectCuid: project.cuid, feature: "domain_research" },
    target: parsed.target,
    market,
  };
}

function checkRange(name: string, range: NumberRange | undefined): void {
  if (!range) return;
  for (const bound of [range.min, range.max]) {
    if (bound !== undefined && !Number.isFinite(bound)) {
      throw invalid("invalid_filter", `The ${name} range needs numbers`);
    }
  }
  if (
    range.min !== undefined &&
    range.max !== undefined &&
    range.min > range.max
  ) {
    throw invalid(
      "invalid_filter",
      `The ${name} range has a minimum above its maximum`,
    );
  }
}

function checkTerms(name: string, terms: string[] | undefined): void {
  if (!terms) return;
  if (terms.length > MAX_TERMS) {
    throw invalid("invalid_filter", `At most ${MAX_TERMS} ${name} terms`);
  }
  if (terms.some((term) => typeof term !== "string")) {
    throw invalid("invalid_filter", `A ${name} term is not text`);
  }
  if (terms.some((term) => term.length > MAX_TERM_LENGTH)) {
    throw invalid("invalid_filter", `A ${name} term is too long`);
  }
  if (terms.some(hasUnsafeText)) {
    throw invalid(
      "invalid_filter",
      `A ${name} term has a control character or a broken character`,
    );
  }
}

type Paging = { page: number; pageSize: DomainPageSize };

function resolvePaging(input: { page?: number; pageSize?: number }): Paging {
  const pageSize = input.pageSize ?? 50;
  if (!(DOMAIN_PAGE_SIZES as readonly number[]).includes(pageSize)) {
    throw invalid("invalid_page_size", "The page size is 50, 100 or 200");
  }
  const page = input.page ?? 1;
  if (!Number.isInteger(page) || page < 1 || page > MAX_PAGE) {
    throw invalid("invalid_page", "Invalid page");
  }
  return { page, pageSize: pageSize as DomainPageSize };
}

function checkSearch(search: string | undefined): void {
  if (search === undefined) return;
  if (typeof search !== "string") {
    throw invalid("invalid_filter", "The search text is not text");
  }
  if (search.length > MAX_SEARCH_LENGTH) {
    throw invalid("invalid_filter", "The search text is too long");
  }
  if (hasUnsafeText(search)) {
    throw invalid(
      "invalid_filter",
      "The search text has a control character or a broken character",
    );
  }
}

const KEYWORD_FILTER_KEYS = [
  "include",
  "exclude",
  "traffic",
  "volume",
  "cpc",
  "difficulty",
  "rank",
];
const PAGE_FILTER_KEYS = ["traffic", "keywordCount"];

/** A filter of the other table is refused here, so an estimate and the call agree. */
function checkFilterKeys(
  filters: object | undefined,
  allowed: readonly string[],
  table: string,
): void {
  for (const key of Object.keys(filters ?? {})) {
    if (!allowed.includes(key)) {
      throw invalid(
        "invalid_filter",
        `The ${table} table has no ${key} filter`,
      );
    }
  }
}

/**
 * 400 when a condition's value is longer than the provider takes (a long
 * scope path or search), before any call. The count of conditions is checked
 * separately and first.
 */
function checkConditionLength(request: { filters?: unknown[] }): void {
  const limit = DOMAIN_RESEARCH_PRICES.maxConditionValueLength;
  if (longestConditionValue(request) > limit) {
    throw invalid(
      "condition_too_long",
      `A filter or the address is too long (at most ${limit} characters)`,
      { limit },
    );
  }
}

/** 400 `too_many_filters` above the provider's limit; the UI disables "Anwenden" with the same rule. */
function checkConditionLimit(
  filters: DomainKeywordFilters | DomainPageFilters | undefined,
  search: string | undefined,
  target: ResearchTarget,
  table: "keywords" | "pages",
): void {
  const count = countFilterConditions(
    { ...filters, search },
    target.scope,
    table,
  );
  if (count > LABS_MAX_FILTER_CONDITIONS) {
    throw invalid(
      "too_many_filters",
      `Too many conditions (${count} of ${LABS_MAX_FILTER_CONDITIONS}). Remove one to apply the filter.`,
      { count, limit: LABS_MAX_FILTER_CONDITIONS },
    );
  }
}

function checkSort(
  sort: DomainSort<string> | undefined,
  keys: readonly string[],
): void {
  if (!sort) return;
  if (!keys.includes(sort.key) || (sort.dir !== "asc" && sort.dir !== "desc")) {
    throw invalid("invalid_sort", "Unknown sort");
  }
}

function keywordsParams(
  r: Resolved,
  input: DomainKeywordsInput,
): RankedKeywordsParams {
  checkSort(input.sort, DOMAIN_KEYWORD_SORT_KEYS);
  checkFilterKeys(input.filters, KEYWORD_FILTER_KEYS, "keywords");
  const f = input.filters ?? {};
  checkTerms("include", f.include);
  checkTerms("exclude", f.exclude);
  for (const [name, range] of [
    ["traffic", f.traffic],
    ["volume", f.volume],
    ["CPC", f.cpc],
    ["difficulty", f.difficulty],
    ["rank", f.rank],
  ] as const) {
    checkRange(name, range);
  }
  checkSearch(input.search);
  checkConditionLimit(input.filters, input.search, r.target, "keywords");
  const paging = resolvePaging(input);
  const params: RankedKeywordsParams = {
    target: { host: r.target.host, path: r.target.path, scope: r.target.scope },
    locationCode: r.market.nationalLocationCode,
    languageCode: r.market.languageCode,
    sort: input.sort as DomainSort<DomainKeywordSortKey> | undefined,
    filters: input.filters,
    search: input.search,
    ...paging,
  };
  checkConditionLength(buildRankedKeywordsRequest(params));
  return params;
}

function pagesParams(
  r: Resolved,
  input: DomainPagesInput,
): RelevantPagesParams {
  checkSort(input.sort, DOMAIN_PAGE_SORT_KEYS);
  checkFilterKeys(input.filters, PAGE_FILTER_KEYS, "pages");
  const f = input.filters ?? {};
  checkRange("traffic", f.traffic);
  checkRange("keyword count", f.keywordCount);
  checkSearch(input.search);
  // The page search resolves percent escapes before it is sent.
  if (input.search !== undefined) checkSearch(decodedText(input.search));
  checkConditionLimit(input.filters, input.search, r.target, "pages");
  const paging = resolvePaging(input);
  const params: RelevantPagesParams = {
    target: { host: r.target.host, path: r.target.path, scope: r.target.scope },
    locationCode: r.market.nationalLocationCode,
    languageCode: r.market.languageCode,
    sort: input.sort as DomainSort<DomainPageSortKey> | undefined,
    filters: input.filters,
    search: input.search,
    ...paging,
  };
  checkConditionLength(buildRelevantPagesRequest(params));
  return params;
}

/**
 * A host as the parser writes it (punycode, no `www.`, no trailing dot), so
 * `bücher.de` and `xn--bcher-kva.de` are one domain. A name the parser refuses
 * stays as it was typed, lower case.
 */
function comparableHost(domain: string): string {
  const parsed = parseResearchTarget(domain);
  return parsed.ok ? parsed.target.host : domain.trim().toLowerCase();
}

function marketOf(r: Resolved): DomainMarket {
  return {
    locationCode: r.market.locationCode,
    locationName: r.market.locationName,
    languageCode: r.market.languageCode,
    nationalLocationCode: r.market.nationalLocationCode,
    nationalLocationName: r.market.nationalLocationName,
    isLocal: r.market.isLocal,
    coverage: r.market.coverage,
  };
}

function targetOf(r: Resolved): DomainTargetSummary {
  const { host, path, scope, display } = r.target;
  return { host, path, scope, display };
}

/**
 * What a request would cost: no provider call and no write. 0 when the cache
 * would answer, marked `cached`. Validates exactly like the call itself, so an
 * estimate for a request the call would refuse is refused too.
 */
export async function estimateDomainRequest(
  actor: Actor,
  projectCuid: string,
  input: DomainEstimateInput,
): Promise<ShownAmounts<ProviderCallEstimate>> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.spend",
  );
  const r = await resolveRequest(actor, project, input);
  const priced = async <P>(
    call: {
      estimate(ctx: Resolved["ctx"], params: P): Promise<ProviderCallEstimate>;
      blocked(ctx: Resolved["ctx"], params: P): Promise<boolean>;
    },
    params: P,
  ): Promise<ProviderCallEstimate> => {
    const estimate = await call.estimate(r.ctx, params);
    // A retry held back after a billed failure is not sent: say so.
    if (!estimate.cached && (await call.blocked(r.ctx, params))) {
      return {
        ...estimate,
        assumptions: [...estimate.assumptions, { key: "retryBlocked" }],
      };
    }
    return estimate;
  };
  const price = () => {
    switch (input.kind) {
      case "overview":
        return priced(fetchDomainRankOverview, overviewParams(r));
      case "keywords":
        return priced(fetchRankedKeywords, keywordsParams(r, input));
      case "pages":
        return priced(fetchRelevantPages, pagesParams(r, input));
      default:
        throw invalid("invalid_kind", "Unknown kind of estimate");
    }
  };
  return shownEstimate(actor, await price());
}

/** A page or a total as the caller may see it: the charge only while amounts are visible. */
async function shownCharge<T extends { costUsd: number | null }>(
  actor: Actor,
  result: T,
): Promise<T> {
  const visible = await amountsVisibleTo(actor);
  return visible
    ? { ...result, amountsVisible: true }
    : { ...result, costUsd: null, amountsVisible: false };
}

function overviewParams(r: Resolved) {
  // The totals always cover the host with all its subdomains.
  return {
    host: r.target.host,
    locationCode: r.market.nationalLocationCode,
    languageCode: r.market.languageCode,
  };
}

/**
 * What identifies a search in the history: target, scope and market. The path
 * has no trailing slash, so `/blog` and `/blog/` are one entry (the request
 * treats them alike too).
 */
function searchIdentity(r: Resolved) {
  return {
    target: {
      host: r.target.host,
      path: r.target.path.replace(/\/+$/, ""),
      scope: r.target.scope,
    },
    locationCode: r.market.locationCode,
    languageCode: r.market.languageCode,
  };
}

/** Language-neutral: the name of the target and the market; the scope is in `params`. */
function searchLabel(r: Resolved): string {
  // No trailing slash: `/blog` and `/blog/` are one entry with one label.
  const parts = [r.target.display.replace(/\/+$/, "")];
  if (r.market.locationName) parts.push(r.market.locationName);
  return parts.join(" · ");
}

/** The view of a request: only what was set, so the entry stays small. */
function viewOf(
  tab: DomainSearchView["tab"],
  input: {
    sort?: DomainSort<string>;
    filters?: DomainKeywordFilters | DomainPageFilters;
    search?: string;
  },
  pageSize?: DomainPageSize,
): DomainSearchView {
  const view: DomainSearchView = { tab };
  if (input.sort) view.sort = { key: input.sort.key, dir: input.sort.dir };
  if (input.filters && Object.keys(input.filters).length > 0) {
    view.filters = input.filters;
  }
  if (input.search !== undefined && input.search.trim() !== "") {
    view.search = input.search;
  }
  if (pageSize !== undefined) view.pageSize = pageSize;
  return view;
}

/**
 * Records the search after a successful run: what was asked (target, scope,
 * market), once per search whichever of the three calls ran, with the cost of
 * every run added up. `params` also holds the last view (tab, sort, filters,
 * page size), which is not part of the identity, and `resultRows` the rows the
 * shown table matches. The money is spent either way, so a failure here is
 * logged and the answer is still returned without a cuid.
 */
async function recordDomainSearch(
  r: Resolved,
  run: {
    costUsd: number;
    resultRows?: number;
    view: DomainSearchView;
    answerKey?: string | null;
  },
): Promise<string | null> {
  try {
    const identity = searchIdentity(r);
    const params: DomainSearchParams = { ...identity, view: run.view };
    const row = await recordSearch({
      projectId: r.project.id,
      actor: r.actor,
      kind: DOMAIN_RESEARCH_KIND,
      params,
      identity,
      label: searchLabel(r),
      resultRows: run.resultRows,
      costUsd: run.costUsd,
      answerKeys: [run.answerKey ?? null],
    });
    return row.cuid;
  } catch (error) {
    log.error({ err: error }, "could not record a domain research search");
    return null;
  }
}

/**
 * A call that failed but was billed (`ProviderError.billedUsd`) still cost
 * money: it is added to the search's cost in the history before the error goes
 * on, so the shown cost includes billed failures. A failure that was not
 * billed, or whose amount is unknown, leaves no trace.
 */
async function recordBilledFailure(
  r: Resolved,
  error: unknown,
  view: DomainSearchView,
): Promise<void> {
  const billed = error instanceof ProviderError ? (error.billedUsd ?? 0) : 0;
  if (billed > 0) await recordDomainSearch(r, { costUsd: billed, view });
}

/** Runs a paid call; a billed failure is recorded, then raised unchanged. */
async function billed<T>(
  r: Resolved,
  view: DomainSearchView,
  run: () => Promise<T>,
): Promise<T> {
  try {
    return await run();
  } catch (error) {
    await recordBilledFailure(r, error, view);
    throw error;
  }
}

/** How an answer was obtained: paid for now, or read from what is stored. */
type Answered = {
  costUsd: number;
  cached: boolean;
  fetchedAt: Date;
  stale: boolean;
  searchCuid: string | null;
};

function provenance(answered: Answered) {
  return {
    costUsd: answered.costUsd,
    amountsVisible: true,
    cached: answered.cached,
    fetchedAt: answered.fetchedAt.toISOString(),
    stale: answered.stale,
    searchCuid: answered.searchCuid,
  };
}

/** An answer without organic keywords or traffic has no figures to show. */
function hasOverviewData(answer: DomainOverviewAnswer): boolean {
  return (
    answer.found &&
    ((answer.organicKeywords ?? 0) > 0 || (answer.estimatedTraffic ?? 0) > 0)
  );
}

async function overviewResult(
  r: Resolved,
  answer: DomainOverviewAnswer,
  answered: Answered,
): Promise<DomainOverviewResult> {
  const hasData = hasOverviewData(answer);
  const competitors = await trackedCompetitorRepo.listDomainsByProject(
    r.project.id,
  );
  return {
    target: targetOf(r),
    market: marketOf(r),
    totalsScope: "subdomains",
    // No data shows no figures: a zero would read as a measurement.
    estimatedTraffic: hasData ? answer.estimatedTraffic : null,
    organicKeywords: hasData ? answer.organicKeywords : null,
    hasData,
    isOwnDomain: isHostWithin(
      r.target.host,
      comparableHost(projectDomain(r.project.rootUrl)),
    ),
    isCompetitor: competitors.some(
      (competitor) => comparableHost(competitor.domain) === r.target.host,
    ),
    ...provenance(answered),
  };
}

/**
 * Totals of the target's host with all its subdomains, whatever the scope. A
 * request above `maxCostUsd` is 422 `cost_above_max`, a project over its limit
 * 402 `spend_limit_reached`; nothing is sent in either case.
 */
export async function getDomainOverview(
  actor: Actor,
  projectCuid: string,
  input: DomainRequestInput,
  options: DomainCallOptions = {},
): Promise<DomainOverviewResult> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.spend",
  );
  const r = await resolveRequest(actor, project, input);
  const result = await hidingAmounts(actor, async () => {
    const maxCostUsd = await agreedCeiling(actor, options, () =>
      fetchDomainRankOverview.estimate(r.ctx, overviewParams(r)),
    );
    return billed(r, viewOf("overview", {}), () =>
      fetchDomainRankOverview(r.ctx, overviewParams(r), { maxCostUsd }),
    );
  });
  const answer = result.data;
  const searchCuid = await recordDomainSearch(r, {
    costUsd: result.costUsd,
    resultRows: hasOverviewData(answer) ? (answer.organicKeywords ?? 0) : 0,
    view: viewOf("overview", {}),
    answerKey: result.answerKey,
  });
  return shownCharge(
    actor,
    await overviewResult(r, answer, { ...result, stale: false, searchCuid }),
  );
}

/** Rows with the markers of the market: tracked on the board, saved in the project. */
async function markKeywords(
  r: Resolved,
  items: RankedKeywordsAnswer["rows"],
): Promise<DomainKeywordRow[]> {
  const normalized = items.map((item) => normalizeSerpKeyword(item.keyword));
  const unique = [...new Set(normalized)];
  const [tracked, saved] = await Promise.all([
    trackedKeywordRepo.listTrackedInMarket(
      r.project.id,
      r.market.locationCode,
      r.market.languageCode,
      unique,
    ),
    listSavedKeywordSet(
      r.project.id,
      r.market.locationCode,
      r.market.languageCode,
      unique,
    ),
  ]);
  return items.map((item, i) => ({
    ...item,
    tracked: tracked.has(normalized[i]!),
    saved: saved.has(normalized[i]!),
  }));
}

async function keywordsResult(
  r: Resolved,
  params: RankedKeywordsParams,
  data: RankedKeywordsAnswer,
  answered: Answered,
): Promise<DomainKeywordsResult> {
  const rows = await markKeywords(r, data.rows);
  return {
    target: targetOf(r),
    market: marketOf(r),
    rows,
    total: data.total ?? rows.length,
    page: params.page,
    pageSize: params.pageSize as DomainPageSize,
    ...provenance(answered),
  };
}

function pagesResult(
  r: Resolved,
  params: RelevantPagesParams,
  data: RelevantPagesAnswer,
  answered: Answered,
): DomainPagesResult {
  return {
    target: targetOf(r),
    market: marketOf(r),
    rows: data.rows,
    total: data.total ?? data.rows.length,
    page: params.page,
    pageSize: params.pageSize as DomainPageSize,
    ...provenance(answered),
  };
}

async function keywordsPage(
  r: Resolved,
  input: DomainKeywordsInput,
  options: DomainCallOptions,
): Promise<DomainKeywordsResult> {
  const params = keywordsParams(r, input);
  const view = viewOf("keywords", input, params.pageSize as DomainPageSize);
  const maxCostUsd = await agreedCeiling(r.actor, options, () =>
    fetchRankedKeywords.estimate(r.ctx, params),
  );
  const result = await billed(r, view, () =>
    fetchRankedKeywords(r.ctx, params, { maxCostUsd }),
  );
  const { rows, total } = result.data;
  const searchCuid = await recordDomainSearch(r, {
    costUsd: result.costUsd,
    resultRows: total ?? rows.length,
    view,
    answerKey: result.answerKey,
  });
  return keywordsResult(r, params, result.data, {
    ...result,
    stale: false,
    searchCuid,
  });
}

/**
 * One page of the keywords the target ranks for, sorted, filtered and paged at
 * the provider (one page of one combination is one request and one cache row).
 * Rows carry `tracked` and `saved` for the market of the search.
 */
export async function listDomainKeywords(
  actor: Actor,
  projectCuid: string,
  input: DomainKeywordsInput,
  options: DomainCallOptions = {},
): Promise<DomainKeywordsResult> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  const r = await resolveRequest(actor, project, input);
  return shownCharge(
    actor,
    await hidingAmounts(actor, () => keywordsPage(r, input, options)),
  );
}

async function pagesPage(
  r: Resolved,
  input: DomainPagesInput,
  options: DomainCallOptions,
): Promise<DomainPagesResult> {
  const params = pagesParams(r, input);
  const view = viewOf("pages", input, params.pageSize as DomainPageSize);
  const maxCostUsd = await agreedCeiling(r.actor, options, () =>
    fetchRelevantPages.estimate(r.ctx, params),
  );
  const result = await billed(r, view, () =>
    fetchRelevantPages(r.ctx, params, { maxCostUsd }),
  );
  const { rows, total } = result.data;
  const searchCuid = await recordDomainSearch(r, {
    costUsd: result.costUsd,
    resultRows: total ?? rows.length,
    view,
    answerKey: result.answerKey,
  });
  return pagesResult(r, params, result.data, {
    ...result,
    stale: false,
    searchCuid,
  });
}

/** One page of the target's pages with organic traffic, sorted, filtered and paged at the provider. */
export async function listDomainPages(
  actor: Actor,
  projectCuid: string,
  input: DomainPagesInput,
  options: DomainCallOptions = {},
): Promise<DomainPagesResult> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  const r = await resolveRequest(actor, project, input);
  return shownCharge(
    actor,
    await hidingAmounts(actor, () => pagesPage(r, input, options)),
  );
}

export type DomainTableName = "keywords" | "pages";

/** The history entry of this target and market, if the list still has it. */
function entryOf(r: Resolved) {
  return researchSearchRepo.findByParamsHash(
    r.project.id,
    DOMAIN_RESEARCH_KIND,
    hashSearchIdentity(searchIdentity(r)),
  );
}

function gone(page?: number): ServiceError {
  return new ServiceError(409, "The result has expired; load it again", {
    code: "result_expired",
    ...(page === undefined ? {} : { page }),
  });
}

/**
 * Shows a stored answer of domain research again, also after its cache time
 * (then `stale`): the overview or one table page of exactly this request.
 * Never pays and never calls the provider; an answer that is not stored any
 * more is 409 `result_expired`. The market need not be covered any more: what
 * is stored was.
 */
export async function reopenDomainResearch(
  actor: Actor,
  projectCuid: string,
  input: DomainEstimateInput,
): Promise<DomainOverviewResult | DomainKeywordsResult | DomainPagesResult> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  const r = await resolveRequest(actor, project, input, {
    requireCoverage: false,
  });
  const entry = await entryOf(r);
  /** The figures of a stored answer, kept readable under the entry. */
  const served = async (hit: {
    fetchedAt: Date;
    stale: boolean;
    answerKey: string | null;
  }): Promise<Answered> => {
    if (entry) {
      await researchSearchRepo.touch(entry.id);
      await linkSearchAnswers(project.id, entry.id, [hit.answerKey]);
    }
    return {
      costUsd: 0,
      cached: true,
      fetchedAt: hit.fetchedAt,
      stale: hit.stale,
      searchCuid: entry?.cuid ?? null,
    };
  };
  const stored = { allowExpired: true } as const;
  const result = async () => {
    switch (input.kind) {
      case "overview": {
        const hit = await fetchDomainRankOverview.peek(
          r.ctx,
          overviewParams(r),
          stored,
        );
        if (!hit) throw gone();
        return overviewResult(r, hit.data, await served(hit));
      }
      case "keywords": {
        const params = keywordsParams(r, input);
        const hit = await fetchRankedKeywords.peek(r.ctx, params, stored);
        if (!hit) throw gone(params.page);
        return keywordsResult(r, params, hit.data, await served(hit));
      }
      case "pages": {
        const params = pagesParams(r, input);
        const hit = await fetchRelevantPages.peek(r.ctx, params, stored);
        if (!hit) throw gone(params.page);
        return pagesResult(r, params, hit.data, await served(hit));
      }
      default:
        throw invalid("invalid_kind", "Unknown kind of search");
    }
  };
  return shownCharge(actor, await result());
}

/**
 * The pages of a table that are already loaded, read from what is stored,
 * expired or not: no request, no ledger entry, no spend check and no provider
 * credentials. A page that is gone is a 409 `result_expired`, so an export
 * never pays. `fetchedAt` is the oldest of the pages.
 */
export async function loadCachedDomainPages(
  actor: Actor,
  projectCuid: string,
  table: DomainTableName,
  input: DomainKeywordsInput & DomainPagesInput,
  pages: number[],
): Promise<{
  rows: (DomainKeywordRow | DomainPageRow)[];
  total: number;
  market: DomainMarket;
  fetchedAt: Date;
}> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  const r = await resolveRequest(actor, project, input, {
    requireCoverage: false,
  });
  const wanted = [...new Set(pages)].sort((a, b) => a - b);
  if (wanted.length === 0)
    throw invalid("nothing_loaded", "No loaded page to export");

  const rows: (DomainKeywordRow | DomainPageRow)[] = [];
  const answerKeys: (string | null)[] = [];
  let oldest = Number.POSITIVE_INFINITY;
  // The provider's count of what matches; a page without one says nothing.
  let total: number | null = null;
  for (const page of wanted) {
    const cached =
      table === "keywords"
        ? await fetchRankedKeywords.peek(
            r.ctx,
            keywordsParams(r, { ...input, page }),
            { allowExpired: true },
          )
        : await fetchRelevantPages.peek(
            r.ctx,
            pagesParams(r, { ...input, page }),
            { allowExpired: true },
          );
    if (!cached) throw gone(page);
    rows.push(
      ...(table === "keywords"
        ? await markKeywords(r, (cached.data as RankedKeywordsAnswer).rows)
        : (cached.data as RelevantPagesAnswer).rows),
    );
    total = cached.data.total ?? total;
    answerKeys.push(cached.answerKey);
    oldest = Math.min(oldest, cached.fetchedAt.getTime());
  }
  const entry = await entryOf(r);
  if (entry) await linkSearchAnswers(project.id, entry.id, answerKeys);
  return {
    rows,
    total: total ?? rows.length,
    market: marketOf(r),
    fetchedAt: new Date(oldest),
  };
}

/**
 * The keyword rows of the loaded pages, for saving them: stored answers only,
 * expired or not, so never a paid call, each row with the date of its page.
 * Unlike an export, a page that is gone is no error: its keywords are saved
 * without metrics.
 */
export async function peekDomainKeywords(
  actor: Actor,
  project: ProjectRow,
  input: DomainKeywordsInput,
  pages: number[],
): Promise<{
  market: ResolvedMarket;
  rows: (RankedKeywordsAnswer["rows"][number] & { fetchedAt: Date })[];
}> {
  const r = await resolveRequest(actor, project, input, {
    requireCoverage: false,
  });
  const rows = [];
  for (const page of new Set(pages)) {
    const cached = await fetchRankedKeywords.peek(
      r.ctx,
      keywordsParams(r, { ...input, page }),
      { allowExpired: true },
    );
    if (!cached) continue;
    const { fetchedAt } = cached;
    rows.push(...cached.data.rows.map((row) => ({ ...row, fetchedAt })));
  }
  return { market: r.market, rows };
}
