import * as trackedCompetitorRepo from "#server/repositories/tracked-competitor.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import type { ProjectRow } from "#server/repositories/project.repo";
import { componentLogger } from "#server/infra/logger";
import type { Actor } from "#server/services/context";
import { ServiceError } from "#server/services/errors";
import { requireOwnedProject } from "#server/services/projects/ownership";
import {
  fetchDomainRankOverview,
  fetchRankedKeywords,
  fetchRelevantPages,
} from "#server/services/provider/calls/domain-research";
import type {
  RankedKeywordsParams,
  RelevantPagesParams,
} from "#server/services/provider/calls/domain-research-request";
import type {
  ProviderCallContext,
  ProviderCallEstimate,
} from "#server/services/provider/types";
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
  type DomainPagesResult,
  type DomainSort,
  type DomainTargetInput,
  type DomainTargetSummary,
  type NumberRange,
} from "~~/shared/types/domain-research";
import { countFilterConditions } from "~~/shared/utils/domain-research-filters";
import { LABS_MAX_FILTER_CONDITIONS } from "~~/shared/utils/domain-research-prices";
import {
  RESEARCH_TARGET_MESSAGES,
  isHostWithin,
  parseResearchTarget,
  type ResearchTarget,
} from "~~/shared/utils/research-target";
import { translator } from "~~/shared/utils/messages";
import { normalizeSerpKeyword } from "~~/shared/utils/serp-keyword-normalize";

import de from "~~/i18n/locales/de";

import { recordSearch } from "./history";
import { resolveMarket, type ResolvedMarket } from "./market";
import { listSavedKeywordSet } from "./saved-markers";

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

export type DomainCallOptions = { maxCostUsd?: number };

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
): Promise<Resolved> {
  const parsed = parseResearchTarget(input.target ?? "", input.scope);
  if (!parsed.ok) {
    throw new ServiceError(400, RESEARCH_TARGET_MESSAGES[parsed.reason], {
      code: "invalid_target",
      reason: parsed.reason,
    });
  }
  const market = await resolveMarket(project, input);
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
  if (
    terms.some(
      (term) => typeof term !== "string" || term.length > MAX_TERM_LENGTH,
    )
  ) {
    throw invalid("invalid_filter", `A ${name} term is too long`);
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
  if (search !== undefined && search.length > MAX_SEARCH_LENGTH) {
    throw invalid("invalid_filter", "The search text is too long");
  }
}

/** 400 `too_many_filters` above the provider's limit; the UI disables "Anwenden" with the same rule. */
function checkConditionLimit(
  filters: DomainKeywordFilters | DomainPageFilters | undefined,
  search: string | undefined,
  target: ResearchTarget,
): void {
  const count = countFilterConditions({ ...filters, search }, target.scope);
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
  checkConditionLimit(input.filters, input.search, r.target);
  const paging = resolvePaging(input);
  return {
    target: { host: r.target.host, path: r.target.path, scope: r.target.scope },
    locationCode: r.market.nationalLocationCode,
    languageCode: r.market.languageCode,
    sort: input.sort as DomainSort<DomainKeywordSortKey> | undefined,
    filters: input.filters,
    search: input.search,
    ...paging,
  };
}

function pagesParams(
  r: Resolved,
  input: DomainPagesInput,
): RelevantPagesParams {
  checkSort(input.sort, DOMAIN_PAGE_SORT_KEYS);
  const f = input.filters ?? {};
  checkRange("traffic", f.traffic);
  checkRange("keyword count", f.keywordCount);
  checkSearch(input.search);
  checkConditionLimit(input.filters, input.search, r.target);
  const paging = resolvePaging(input);
  return {
    target: { host: r.target.host, path: r.target.path, scope: r.target.scope },
    locationCode: r.market.nationalLocationCode,
    languageCode: r.market.languageCode,
    sort: input.sort as DomainSort<DomainPageSortKey> | undefined,
    filters: input.filters,
    search: input.search,
    ...paging,
  };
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
): Promise<ProviderCallEstimate> {
  const project = await requireOwnedProject(actor, projectCuid);
  const r = await resolveRequest(actor, project, input);
  switch (input.kind) {
    case "overview":
      return fetchDomainRankOverview.estimate(r.ctx, overviewParams(r));
    case "keywords":
      return fetchRankedKeywords.estimate(r.ctx, keywordsParams(r, input));
    case "pages":
      return fetchRelevantPages.estimate(r.ctx, pagesParams(r, input));
    default:
      throw invalid("invalid_kind", "Unknown kind of estimate");
  }
}

function overviewParams(r: Resolved) {
  // The totals always cover the host with all its subdomains.
  return {
    host: r.target.host,
    locationCode: r.market.nationalLocationCode,
    languageCode: r.market.languageCode,
  };
}

/** The search that the history stores: what was asked, without paging. */
function searchParams(r: Resolved) {
  return {
    target: { host: r.target.host, path: r.target.path, scope: r.target.scope },
    locationCode: r.market.locationCode,
    languageCode: r.market.languageCode,
  };
}

function searchLabel(r: Resolved): string {
  const t = translator(de);
  const parts = [
    r.target.display,
    t(`research.target.scope.${r.target.scope}`),
  ];
  if (r.market.locationName) parts.push(r.market.locationName);
  return parts.join(" · ");
}

/**
 * Records the search after a successful run: what was asked (target, scope,
 * market), once per search whichever of the three calls ran, with the cost of
 * every run added up. The money is spent either way, so a failure here is
 * logged and the answer is still returned without a cuid.
 */
async function recordDomainSearch(
  r: Resolved,
  costUsd: number,
): Promise<string | null> {
  try {
    const row = await recordSearch({
      projectId: r.project.id,
      actor: r.actor,
      kind: DOMAIN_RESEARCH_KIND,
      params: searchParams(r),
      label: searchLabel(r),
      costUsd,
    });
    return row.cuid;
  } catch (error) {
    log.error({ err: error }, "could not record a domain research search");
    return null;
  }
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
  const project = await requireOwnedProject(actor, projectCuid);
  const r = await resolveRequest(actor, project, input);
  const result = await fetchDomainRankOverview(r.ctx, overviewParams(r), {
    maxCostUsd: options.maxCostUsd,
  });
  const answer = result.data;
  const hasData =
    answer.found &&
    ((answer.organicKeywords ?? 0) > 0 || (answer.estimatedTraffic ?? 0) > 0);

  const competitors = await trackedCompetitorRepo.listDomainsByProject(
    project.id,
  );
  const searchCuid = await recordDomainSearch(r, result.costUsd);
  return {
    target: targetOf(r),
    market: marketOf(r),
    totalsScope: "subdomains",
    // No data shows no figures: a zero would read as a measurement.
    estimatedTraffic: hasData ? answer.estimatedTraffic : null,
    organicKeywords: hasData ? answer.organicKeywords : null,
    hasData,
    isOwnDomain: isHostWithin(r.target.host, projectDomain(project.rootUrl)),
    isCompetitor: competitors.some(
      (competitor) => competitor.domain.toLowerCase() === r.target.host,
    ),
    costUsd: result.costUsd,
    cached: result.cached,
    fetchedAt: result.fetchedAt.toISOString(),
    searchCuid,
  };
}

async function keywordsPage(
  r: Resolved,
  input: DomainKeywordsInput,
  options: DomainCallOptions,
  record: boolean,
): Promise<DomainKeywordsResult> {
  const params = keywordsParams(r, input);
  const result = await fetchRankedKeywords(r.ctx, params, {
    maxCostUsd: options.maxCostUsd,
  });
  const { rows: items, total } = result.data;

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
  const rows: DomainKeywordRow[] = items.map((item, i) => ({
    ...item,
    tracked: tracked.has(normalized[i]!),
    saved: saved.has(normalized[i]!),
  }));

  const searchCuid = record
    ? await recordDomainSearch(r, result.costUsd)
    : null;
  return {
    target: targetOf(r),
    market: marketOf(r),
    rows,
    total: total ?? rows.length,
    page: params.page,
    pageSize: params.pageSize as DomainPageSize,
    costUsd: result.costUsd,
    cached: result.cached,
    fetchedAt: result.fetchedAt.toISOString(),
    searchCuid,
  };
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
  const project = await requireOwnedProject(actor, projectCuid);
  const r = await resolveRequest(actor, project, input);
  return keywordsPage(r, input, options, true);
}

async function pagesPage(
  r: Resolved,
  input: DomainPagesInput,
  options: DomainCallOptions,
  record: boolean,
): Promise<DomainPagesResult> {
  const params = pagesParams(r, input);
  const result = await fetchRelevantPages(r.ctx, params, {
    maxCostUsd: options.maxCostUsd,
  });
  const { rows, total } = result.data;
  const searchCuid = record
    ? await recordDomainSearch(r, result.costUsd)
    : null;
  return {
    target: targetOf(r),
    market: marketOf(r),
    rows,
    total: total ?? rows.length,
    page: params.page,
    pageSize: params.pageSize as DomainPageSize,
    costUsd: result.costUsd,
    cached: result.cached,
    fetchedAt: result.fetchedAt.toISOString(),
    searchCuid,
  };
}

/** One page of the target's pages with organic traffic, sorted, filtered and paged at the provider. */
export async function listDomainPages(
  actor: Actor,
  projectCuid: string,
  input: DomainPagesInput,
  options: DomainCallOptions = {},
): Promise<DomainPagesResult> {
  const project = await requireOwnedProject(actor, projectCuid);
  const r = await resolveRequest(actor, project, input);
  return pagesPage(r, input, options, true);
}

export type DomainTableName = "keywords" | "pages";

/**
 * The pages of a table that are already loaded, read from the cache only: every
 * page is requested with `maxCostUsd: 0`, so a page that is gone is a 409
 * `result_expired` and an export never pays.
 */
export async function loadCachedDomainPages(
  actor: Actor,
  projectCuid: string,
  table: DomainTableName,
  input: DomainKeywordsInput & DomainPagesInput,
  pages: number[],
): Promise<{
  rows: (DomainKeywordRow | DomainPagesResult["rows"][number])[];
  total: number;
  market: DomainMarket;
}> {
  const project = await requireOwnedProject(actor, projectCuid);
  const r = await resolveRequest(actor, project, input);
  const wanted = [...new Set(pages)].sort((a, b) => a - b);
  if (wanted.length === 0)
    throw invalid("nothing_loaded", "No loaded page to export");

  const rows: (DomainKeywordRow | DomainPagesResult["rows"][number])[] = [];
  let total = 0;
  for (const page of wanted) {
    try {
      const answer =
        table === "keywords"
          ? await keywordsPage(r, { ...input, page }, { maxCostUsd: 0 }, false)
          : await pagesPage(r, { ...input, page }, { maxCostUsd: 0 }, false);
      rows.push(...answer.rows);
      total = answer.total;
    } catch (error) {
      if (
        error instanceof ServiceError &&
        error.data?.code === "cost_above_max"
      ) {
        throw new ServiceError(
          409,
          "A loaded page has expired; load it again",
          {
            code: "result_expired",
            page,
          },
        );
      }
      throw error;
    }
  }
  return { rows, total, market: marketOf(r) };
}
