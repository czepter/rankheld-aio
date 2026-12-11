import { createHash } from "node:crypto";

import * as gscDailyRepo from "#server/repositories/gsc-daily.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import * as queryInsightsRepo from "#server/repositories/query-insights.repo";
import * as researchSearchRepo from "#server/repositories/research-search.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import { inTransaction } from "#server/repositories/transaction.repo";
import type { Actor } from "#server/services/context";
import { isSystemContext } from "#server/services/context";
import { ServiceError } from "#server/services/errors";
import { requireOwnedProject } from "#server/services/projects/ownership";
import { assertProviderConfigured } from "#server/services/provider/configured";
import { canonicalJson } from "#server/services/provider/cache-key";
import { CostAboveMaxError } from "#server/services/provider/errors";
import type {
  AdsKeywordRow,
  ProviderKeywordRow,
} from "#server/services/provider/calls/keyword-research-parse";
import { checkSpend } from "#server/services/spend/check";
import { subtractDaysIso } from "#server/utils/date-window";
import type {
  KeywordResearchEstimate,
  KeywordResearchInput,
  KeywordResearchResult,
  KeywordResearchRow,
  KeywordResearchSearchSummary,
  KeywordSeedOverview,
  KeywordSeedResult,
  SuggestedSeed,
} from "~~/shared/types/keyword-research";
import { groupVariants } from "~~/shared/utils/keyword-research";
import { PROVIDER_FEATURES } from "~~/shared/utils/provider-features";
import { KEYWORD_RESEARCH_PRICES_AS_OF } from "~~/shared/utils/serp-cost-prices";
import { normalizeSerpKeyword } from "~~/shared/utils/serp-keyword-normalize";

import { getContextTopics } from "./context-topics";
import {
  resolveSearch,
  storedParams,
  type ResolvedSearch,
  type StoredSearchParams,
} from "./keyword-research-input";
import {
  allOutcomes,
  assemble,
  peekExecutor,
  priceAssembly,
  runExecutor,
  type Assembly,
  type Outcome,
} from "./keyword-research-pipeline";
import { listSavedKeywordSet } from "./saved-markers";

export const KEYWORD_RESEARCH_KIND = "keyword_ideas";
/** Searches kept per project and kind. */
export const RESEARCH_HISTORY_LIMIT = 20;

const SEED_SUGGESTION_LIMIT = 10;
const SEED_WINDOW_DAYS = 28;
const SEED_MIN_IMPRESSIONS = 10;
/** Position bands of the seed rule: just behind the top three and behind page one. */
const SEED_BANDS = [
  { min: 4, max: 6 },
  { min: 11, max: 20 },
];

function spendContext(r: ResolvedSearch) {
  return {
    projectId: r.project.id,
    userId: isSystemContext(r.actor) ? null : r.actor,
    actorReason: isSystemContext(r.actor) ? r.actor.reason : null,
    feature: "keyword_research" as const,
  };
}

/**
 * Up to 10 seeds worth researching, free: Search Console queries of the last
 * 28 days (ending on the project's newest Search Console day) that sit at
 * position 4 to 6 or 11 to 20 with at least 10 impressions, most impressions
 * first; then the topics of the project context. Without either the list is
 * empty.
 */
export async function suggestSeeds(
  actor: Actor,
  projectCuid: string,
): Promise<SuggestedSeed[]> {
  const project = await requireOwnedProject(actor, projectCuid);
  const suggestions: SuggestedSeed[] = [];
  const seen = new Set<string>();
  const add = (keyword: string, source: SuggestedSeed["source"]) => {
    const normalized = normalizeSerpKeyword(keyword);
    if (normalized === "" || seen.has(normalized)) return;
    if (suggestions.length >= SEED_SUGGESTION_LIMIT) return;
    seen.add(normalized);
    suggestions.push({ keyword: normalized, source });
  };

  const properties = await gscPropertyRepo.findByProjectIds([project.id]);
  const propertyIds = properties.map((property) => property.id);
  const latest =
    propertyIds.length > 0
      ? await gscDailyRepo.latestDateByProjectId(project.id)
      : null;
  if (latest) {
    const rows = await queryInsightsRepo.queriesInBands(
      propertyIds,
      subtractDaysIso(latest, SEED_WINDOW_DAYS - 1),
      latest,
      SEED_BANDS,
      SEED_MIN_IMPRESSIONS,
      SEED_SUGGESTION_LIMIT,
    );
    for (const row of rows) add(row.query, "gsc");
  }

  for (const topic of await getContextTopics(project.id)) add(topic, "context");
  return suggestions;
}

/** What a run would cost, with no provider call and no write. */
export async function estimateKeywordResearch(
  actor: Actor,
  projectCuid: string,
  input: KeywordResearchInput,
): Promise<KeywordResearchEstimate> {
  const project = await requireOwnedProject(actor, projectCuid);
  const r = await resolveSearch(actor, project, input);
  return estimateResolved(r);
}

async function estimateResolved(
  r: ResolvedSearch,
): Promise<KeywordResearchEstimate> {
  const assembly = await assemble(r, peekExecutor);
  const price = priceAssembly(r, assembly);
  const cached = assembly.seeds.map((seed) => ({
    seed: seed.seed,
    cached: seed.complete && seed.outcomes.every((o) => o.kind === "ok"),
  }));
  const allCached = price.maxUsd === 0 && price.units === 0;
  return {
    expectedUsd: roundCost(price.expectedUsd),
    maxUsd: roundCost(price.maxUsd),
    units: price.units,
    assumptions: allCached ? [{ key: "cached" }] : price.assumptions,
    pricesAsOf: KEYWORD_RESEARCH_PRICES_AS_OF,
    seeds: cached,
    coverage: r.market.coverage,
    market: marketOf(r),
  };
}

function roundCost(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function marketOf(r: ResolvedSearch) {
  const { coverage: _coverage, ...market } = r.market;
  return market;
}

/** Cached-until of a search: the earliest end of its answers' lifetime. */
function cachedUntilOf(assembly: Assembly): Date | null {
  const ttlMs = PROVIDER_FEATURES.keyword_research.ttlSeconds * 1000;
  let earliest: number | null = null;
  for (const outcome of allOutcomes(assembly)) {
    if (outcome.kind !== "ok") continue;
    const end = outcome.fetchedAt.getTime() + ttlMs;
    earliest = earliest === null ? end : Math.min(earliest, end);
  }
  return earliest === null ? null : new Date(earliest);
}

type LocalIndex = Map<string, AdsKeywordRow>;

function withLocalValues<
  T extends {
    volume: number | null;
    cpc: number | null;
    competition: number | null;
    monthlySearches: ProviderKeywordRow["monthlySearches"];
  },
>(row: T, key: string, local: LocalIndex | null): T {
  if (!local) return row;
  // A keyword without a local value stays empty; it never shows the national one.
  const value = local.get(key);
  return {
    ...row,
    volume: value?.volume ?? null,
    cpc: value?.cpc ?? null,
    competition: value?.competition ?? null,
    monthlySearches: value?.monthlySearches ?? null,
  };
}

function errorInfo(error: ServiceError) {
  const code =
    typeof error.data?.code === "string"
      ? error.data.code
      : `http_${error.statusCode}`;
  return {
    code,
    message: error.statusCode < 500 ? error.message : "The data provider failed",
  };
}

function firstError(outcomes: Outcome<unknown>[]): ServiceError | null {
  for (const outcome of outcomes) {
    if (outcome.kind === "error") return outcome.error;
  }
  return null;
}

async function buildSeeds(
  r: ResolvedSearch,
  assembly: Assembly,
): Promise<Omit<KeywordResearchResult, "search">> {
  const localOutcomes = assembly.local?.outcomes ?? [];
  // A failed local call must not show national numbers under a local heading.
  const local: LocalIndex | null = assembly.local
    ? assembly.local.byKeyword
    : null;
  const localError = firstError(localOutcomes);

  const allKeywords = new Set<string>();
  for (const seed of assembly.seeds) {
    for (const row of seed.rows) allKeywords.add(row.normalizedKeyword);
  }
  const keywordList = [...allKeywords];
  const [tracked, saved] = await Promise.all([
    trackedKeywordRepo.listTrackedInMarket(
      r.project.id,
      r.market.locationCode,
      r.market.languageCode,
      keywordList,
    ),
    listSavedKeywordSet(
      r.project.id,
      r.market.locationCode,
      r.market.languageCode,
      keywordList,
    ),
  ]);

  const seeds: KeywordSeedResult[] = assembly.seeds.map((seed) => {
    let rows: KeywordResearchRow[] = seed.rows.map((row) => ({
      ...withLocalValues(row, row.normalizedKeyword, local),
      isTracked: tracked.has(row.normalizedKeyword),
      isSaved: saved.has(row.normalizedKeyword),
    }));
    if (r.groupVariants) rows = groupVariants(rows);

    const overviewRow = assembly.overview?.byKeyword.get(seed.seed);
    const overview: KeywordSeedOverview | null = overviewRow
      ? (({ volume, cpc, competition, difficulty, intent, monthlySearches }) => ({
          volume,
          cpc,
          competition,
          difficulty,
          intent,
          monthlySearches,
        }))(withLocalValues(overviewRow, seed.seed, local))
      : null;

    const oks = seed.outcomes.filter(
      (o): o is Extract<Outcome<unknown>, { kind: "ok" }> => o.kind === "ok",
    );
    const fetchedAt =
      oks.length > 0
        ? new Date(Math.min(...oks.map((o) => o.fetchedAt.getTime())))
        : null;
    return {
      seed: seed.seed,
      overview,
      rows,
      requested: seed.requested,
      returned: seed.rows.length,
      cached: oks.length > 0 && oks.every((o) => o.cached),
      costUsd: oks.reduce((sum, o) => sum + o.costUsd, 0),
      fetchedAt: fetchedAt ? fetchedAt.toISOString() : null,
      ...(seed.notice ? { notice: seed.notice } : {}),
      ...(seed.error ? { error: errorInfo(seed.error) } : {}),
    };
  });

  const costUsd = allOutcomes(assembly).reduce(
    (sum, o) => (o.kind === "ok" ? sum + o.costUsd : sum),
    0,
  );
  const overviewError =
    assembly.overview?.outcome.kind === "error"
      ? errorInfo(assembly.overview.outcome.error)
      : null;
  return {
    coverage: r.market.coverage,
    market: marketOf(r),
    clickstream: r.clickstream,
    costUsd: roundCost(costUsd),
    seeds,
    ...(overviewError ? { overviewError } : {}),
    ...(localError ? { localVolumeError: errorInfo(localError) } : {}),
  };
}

function paramsHash(params: StoredSearchParams): string {
  // Whether variants are grouped is a view; it must not make a second history row.
  const { groupVariants: _view, ...search } = params;
  return createHash("sha256").update(canonicalJson(search)).digest("hex");
}

async function recordSearch(
  r: ResolvedSearch,
  assembly: Assembly,
  built: Omit<KeywordResearchResult, "search">,
): Promise<string> {
  const params = storedParams(r);
  const cachedUntil = cachedUntilOf(assembly);
  const resultRows = built.seeds.reduce((sum, seed) => sum + seed.returned, 0);
  const row = await inTransaction(async () => {
    const saved = await researchSearchRepo.upsert({
      projectId: r.project.id,
      userId: isSystemContext(r.actor) ? null : r.actor,
      kind: KEYWORD_RESEARCH_KIND,
      params: { ...params, cachedUntil: cachedUntil?.toISOString() ?? null },
      paramsHash: paramsHash(params),
      resultRows,
      costUsd: built.costUsd,
    });
    // The 21st search removes the oldest, in the same transaction.
    await researchSearchRepo.trimToNewest(
      r.project.id,
      KEYWORD_RESEARCH_KIND,
      RESEARCH_HISTORY_LIMIT,
    );
    return saved;
  });
  return row.cuid;
}

/**
 * Runs a search: one call per seed and source through the gateway (cache, cost
 * ledger, spend guard), then the history row. `maxCostUsd` is the most the
 * caller agrees to pay, normally the `maxUsd` of the estimate it was shown.
 *
 * Everything is checked before the first call: a worst case above
 * `maxCostUsd` is 422 `cost_above_max`, a project or instance over its limit is
 * 402 `spend_limit_reached`, and nothing is sent in either case. A seed whose
 * calls fail carries its error and the other seeds go on; when every seed
 * failed the first failure is raised as it is.
 */
export async function runKeywordResearch(
  actor: Actor,
  projectCuid: string,
  input: KeywordResearchInput,
  options: { maxCostUsd?: number } = {},
): Promise<KeywordResearchResult> {
  const project = await requireOwnedProject(actor, projectCuid);
  const r = await resolveSearch(actor, project, input);

  const estimate = await estimateResolved(r);
  if (
    options.maxCostUsd !== undefined &&
    estimate.maxUsd > options.maxCostUsd + 1e-9
  ) {
    throw new CostAboveMaxError(estimate.maxUsd, options.maxCostUsd);
  }
  if (estimate.maxUsd > 0) {
    assertProviderConfigured();
    await checkSpend(spendContext(r), estimate, {
      maxCostUsd: options.maxCostUsd,
      class: "adhoc",
    });
  }

  const assembly = await assemble(
    r,
    runExecutor({ maxCostUsd: options.maxCostUsd }),
  );
  if (assembly.seeds.every((seed) => seed.error)) {
    throw assembly.seeds[0]!.error!;
  }

  const built = await buildSeeds(r, assembly);
  const cuid = await recordSearch(r, assembly, built);
  return { search: { cuid }, ...built };
}

function summaryOf(
  row: researchSearchRepo.ResearchSearchRow,
  now: Date,
): KeywordResearchSearchSummary {
  const params = row.params as StoredSearchParams & { cachedUntil?: string | null };
  const until = params.cachedUntil ? new Date(params.cachedUntil) : null;
  return {
    cuid: row.cuid,
    seeds: params.seeds,
    locationCode: params.locationCode,
    languageCode: params.languageCode,
    limit: params.limit,
    source: params.source,
    clickstream: params.clickstream,
    groupVariants: params.groupVariants,
    resultRows: row.resultRows,
    costUsd: row.costUsd,
    createdAt: row.createdAt.toISOString(),
    lastOpenedAt: row.lastOpenedAt.toISOString(),
    cachedUntil: until && until.getTime() > now.getTime() ? until.toISOString() : null,
  };
}

/** The 20 newest searches of the project. */
export async function listResearchSearches(
  actor: Actor,
  projectCuid: string,
): Promise<KeywordResearchSearchSummary[]> {
  const project = await requireOwnedProject(actor, projectCuid);
  const rows = await researchSearchRepo.listNewest(
    project.id,
    KEYWORD_RESEARCH_KIND,
    RESEARCH_HISTORY_LIMIT,
  );
  const now = new Date();
  return rows.map((row) => summaryOf(row, now));
}

export type OpenedSearch =
  | { expired: false; result: KeywordResearchResult }
  | {
      expired: true;
      search: { cuid: string };
      estimate: KeywordResearchEstimate;
    };

/**
 * Reopens a search from the cache. Every call of the search still cached: the
 * full result, `cached` and free. Otherwise `expired` with the price of
 * searching again. A read never pays and never calls the provider.
 */
export async function openResearchSearch(
  actor: Actor,
  projectCuid: string,
  searchCuid: string,
): Promise<OpenedSearch> {
  const project = await requireOwnedProject(actor, projectCuid);
  const row = await researchSearchRepo.findByCuid(project.id, searchCuid);
  if (!row) throw new ServiceError(404, "Search not found");

  const stored = row.params as StoredSearchParams;
  const r = await resolveSearch(actor, project, {
    seeds: stored.seeds,
    locationCode: stored.locationCode,
    languageCode: stored.languageCode,
    limit: stored.limit,
    source: stored.source,
    clickstream: stored.clickstream,
    groupVariants: stored.groupVariants,
  });
  const assembly = await assemble(r, peekExecutor);
  const price = priceAssembly(r, assembly);
  const complete =
    assembly.seeds.every((seed) => seed.complete) &&
    allOutcomes(assembly).every((o) => o.kind === "ok") &&
    assembly.local?.unknownKeywordCount == null;
  if (!complete) {
    return {
      expired: true,
      search: { cuid: row.cuid },
      estimate: {
        expectedUsd: roundCost(price.expectedUsd),
        maxUsd: roundCost(price.maxUsd),
        units: price.units,
        assumptions: price.assumptions,
        pricesAsOf: KEYWORD_RESEARCH_PRICES_AS_OF,
        seeds: assembly.seeds.map((seed) => ({
          seed: seed.seed,
          cached: seed.complete && seed.outcomes.every((o) => o.kind === "ok"),
        })),
        coverage: r.market.coverage,
        market: marketOf(r),
      },
    };
  }
  await researchSearchRepo.touch(row.id);
  const built = await buildSeeds(r, assembly);
  return { expired: false, result: { search: { cuid: row.cuid }, ...built } };
}
