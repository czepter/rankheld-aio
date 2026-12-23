import * as gscDailyRepo from "#server/repositories/gsc-daily.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import * as queryInsightsRepo from "#server/repositories/query-insights.repo";
import * as answerRepo from "#server/repositories/research-search-answer.repo";
import * as researchSearchRepo from "#server/repositories/research-search.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import type { Actor } from "#server/services/context";
import { isSystemContext } from "#server/services/context";
import { ServiceError } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";
import { assertProviderConfigured } from "#server/services/provider/configured";
import {
  COST_ABOVE_MAX_CODE,
  CostAboveMaxError,
  ProviderError,
} from "#server/services/provider/errors";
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
import { amountsVisibleTo } from "#server/services/spend/amounts-visible";
import {
  COST_ABOVE_MAX_HIDDEN,
  hidingAmounts,
  shownEstimate,
  agreedCeiling,
  type CostCeiling,
} from "#server/services/spend/owner-amounts";
import type { ShownAmounts } from "~~/shared/utils/cost-estimate";
import { KEYWORD_RESEARCH_PRICES_AS_OF } from "~~/shared/utils/serp-cost-prices";
import { normalizeSerpKeyword } from "~~/shared/utils/serp-keyword-normalize";

import { getContextTopics } from "./context-topics";
import {
  RESEARCH_HISTORY_LIMIT,
  hashSearchIdentity,
  recordSearch,
} from "./history";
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
  seedBlocked,
  seedOutcomes,
  storedExecutor,
  type Assembly,
  type Outcome,
  type SeedAssembly,
} from "./keyword-research-pipeline";
import { listSavedKeywordSet } from "./saved-markers";
import { linkSearchAnswers } from "./search-answers";

export const KEYWORD_RESEARCH_KIND = "keyword_ideas";
export { RESEARCH_HISTORY_LIMIT };

/** What a search id looks like: letters, digits, `-` and `_`, at most 64. */
const SEARCH_CUID = /^[A-Za-z0-9_-]{1,64}$/;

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
    ownerId: r.project.userId,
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
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.spend",
  );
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
): Promise<ShownAmounts<KeywordResearchEstimate>> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.spend",
  );
  const r = await resolveSearch(actor, project, input);
  return shownResearchEstimate(actor, await estimateResolved(r));
}

/** The estimate as the caller may see it, its lines included. */
async function shownResearchEstimate(
  actor: Actor,
  estimate: KeywordResearchEstimate,
): Promise<ShownAmounts<KeywordResearchEstimate>> {
  const shown = await shownEstimate(actor, estimate);
  if (shown.amountsVisible) return shown;
  return {
    ...shown,
    breakdown: shown.breakdown.map((row) => ({
      ...row,
      expectedUsd: null,
      maxUsd: null,
    })),
  };
}

/**
 * A run's answer as the caller may see it: without amounts, the charges are
 * null and a refused seed names no price.
 */
async function shownResult<T extends Omit<KeywordResearchResult, "search">>(
  actor: Actor,
  built: T,
): Promise<T> {
  if (await amountsVisibleTo(actor)) return { ...built, amountsVisible: true };
  const worded = (error: { code: string; message: string }) =>
    error.code === COST_ABOVE_MAX_CODE
      ? { code: error.code, message: COST_ABOVE_MAX_HIDDEN }
      : error;
  return {
    ...built,
    amountsVisible: false,
    costUsd: null,
    seeds: built.seeds.map((seed) => ({
      ...seed,
      costUsd: null,
      ...(seed.error ? { error: worded(seed.error) } : {}),
      ...(seed.partialError ? { partialError: worded(seed.partialError) } : {}),
    })),
    ...(built.overviewError
      ? { overviewError: worded(built.overviewError) }
      : {}),
    ...(built.localVolumeError
      ? { localVolumeError: worded(built.localVolumeError) }
      : {}),
  };
}

/** Every answer of the seed is in the cache (or the seed needs none). */
function seedCached(seed: SeedAssembly): boolean {
  return seed.complete && seedOutcomes(seed).every((o) => o.kind === "ok");
}

function estimateOf(
  r: ResolvedSearch,
  assembly: Assembly,
): KeywordResearchEstimate {
  const price = priceAssembly(r, assembly);
  const allCached = price.maxUsd === 0 && price.units === 0;
  return {
    expectedUsd: roundCost(price.expectedUsd),
    maxUsd: roundCost(price.maxUsd),
    units: price.units,
    assumptions: allCached ? [{ key: "cached" }] : price.assumptions,
    pricesAsOf: KEYWORD_RESEARCH_PRICES_AS_OF,
    breakdown: price.breakdown.map((row) => ({
      ...row,
      expectedUsd: roundCost(row.expectedUsd!),
      maxUsd: roundCost(row.maxUsd!),
    })),
    seeds: assembly.seeds.map((seed) => ({
      seed: seed.seed,
      cached: seedCached(seed),
      ...(seedBlocked(seed) ? { blocked: true } : {}),
    })),
    coverage: r.market.coverage,
    market: marketOf(r),
  };
}

/**
 * The local volume batches an earlier run of this very search stored: what a
 * repeat or a retry must ask for again to find its answers in the cache.
 */
function localBatchesOf(params: unknown): string[][] {
  const raw = (params as { localBatches?: unknown } | null)?.localBatches;
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (batch): batch is string[] =>
      Array.isArray(batch) && batch.every((name) => typeof name === "string"),
  );
}

/** What identifies a search in the history: whether variants are grouped is a view, not part of it. */
function searchIdentity(params: StoredSearchParams) {
  const { groupVariants: _view, ...identity } = params;
  return identity;
}

async function storedBatchesOf(r: ResolvedSearch): Promise<string[][]> {
  const row = await researchSearchRepo.findByParamsHash(
    r.project.id,
    KEYWORD_RESEARCH_KIND,
    hashSearchIdentity(searchIdentity(storedParams(r))),
  );
  return row ? localBatchesOf(row.params) : [];
}

async function estimateResolved(
  r: ResolvedSearch,
  localBatches?: string[][],
): Promise<KeywordResearchEstimate> {
  const batches = localBatches ?? (await storedBatchesOf(r));
  return estimateOf(
    r,
    await assemble(r, peekExecutor, { localBatches: batches }),
  );
}

function roundCost(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function marketOf(r: ResolvedSearch) {
  const { coverage: _coverage, ...market } = r.market;
  return market;
}

/**
 * Cached-until of a search: the earliest end of the answers' lifetime, over
 * the seeds that can still be opened (every answer they need is known). A seed
 * that failed has nothing cached to wait for, so it does not shorten or
 * lengthen the date; when no seed can be opened there is no date.
 */
function cachedUntilOf(assembly: Assembly): Date | null {
  const ttlMs = PROVIDER_FEATURES.keyword_research.ttlSeconds * 1000;
  let earliest: number | null = null;
  const consider = (outcomes: Outcome<unknown>[]) => {
    for (const outcome of outcomes) {
      if (outcome.kind !== "ok") continue;
      const end = outcome.fetchedAt.getTime() + ttlMs;
      earliest = earliest === null ? end : Math.min(earliest, end);
    }
  };
  const openable = assembly.seeds.filter(
    (seed) =>
      !seed.error && seedOutcomes(seed).every((o) => o.kind !== "error"),
  );
  if (openable.length === 0) return null;
  for (const seed of openable) consider(seedOutcomes(seed));
  if (assembly.overview) consider([assembly.overview.outcome]);
  return earliest === null ? null : new Date(earliest);
}

type OkOutcome = Extract<Outcome<unknown>, { kind: "ok" }>;

function okOf(outcomes: readonly Outcome<unknown>[]): OkOutcome[] {
  return outcomes.filter((o): o is OkOutcome => o.kind === "ok");
}

/** The keys of the stored answers these outcomes came from. */
function answerKeysOf(assembly: Assembly): (string | null)[] {
  return okOf(allOutcomes(assembly)).map((o) => o.answerKey);
}

type LocalIndex = Map<string, AdsKeywordRow>;

function withLocalValues<
  T extends {
    volume: number | null;
    cpc: number | null;
    competition: number | null;
    monthlySearches: ProviderKeywordRow["monthlySearches"];
    clickstream: boolean;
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
    // Local numbers come from Google Ads, never from clickstream.
    clickstream: false,
  };
}

function errorInfo(error: ServiceError) {
  const code =
    typeof error.data?.code === "string"
      ? error.data.code
      : `http_${error.statusCode}`;
  return {
    code,
    message:
      error instanceof ProviderError || error.statusCode >= 500
        ? "The data provider failed"
        : error.message,
  };
}

function firstError(outcomes: Outcome<unknown>[]): ServiceError | null {
  for (const outcome of outcomes) {
    if (outcome.kind === "error") return outcome.error;
  }
  return null;
}

/** What the outcomes cost: the answers paid for and the failures that were billed. */
function costOf(outcomes: readonly Outcome<unknown>[]): number {
  return outcomes.reduce((sum, o) => {
    if (o.kind === "ok") return sum + o.costUsd;
    if (o.kind === "error") return sum + o.billedUsd;
    return sum;
  }, 0);
}

/** The answer of a run with its real charge; `shownResult` words it for the caller. */
type BuiltResult = Omit<KeywordResearchResult, "search" | "costUsd"> & {
  costUsd: number;
};

async function buildSeeds(
  r: ResolvedSearch,
  assembly: Assembly,
): Promise<BuiltResult> {
  // A city or region shows Google Ads values only. A seed whose local call did
  // not happen or failed has empty cells, never the national numbers.
  const isLocalMarket = r.market.coverage === "full" && r.market.isLocal;
  const localError = firstError(
    assembly.seeds.flatMap((seed) => seed.local?.outcomes ?? []),
  );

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
    const local: LocalIndex | null = isLocalMarket
      ? (seed.local?.byKeyword ?? new Map())
      : null;
    let rows: KeywordResearchRow[] = seed.rows.map((row) => ({
      ...withLocalValues(row, row.normalizedKeyword, local),
      isTracked: tracked.has(row.normalizedKeyword),
      isSaved: saved.has(row.normalizedKeyword),
    }));
    if (r.groupVariants) rows = groupVariants(rows);

    const overviewRow = assembly.overview?.byKeyword.get(seed.seed);
    const overview: KeywordSeedOverview | null = overviewRow
      ? (({
          volume,
          cpc,
          competition,
          difficulty,
          intent,
          monthlySearches,
          clickstream,
        }) => ({
          volume,
          cpc,
          competition,
          difficulty,
          intent,
          monthlySearches,
          clickstream,
        }))(withLocalValues(overviewRow, seed.seed, local))
      : null;

    const outcomes = seedOutcomes(seed);
    const partialFailure = firstError(outcomes);
    const oks = okOf(outcomes);
    // The overview figures of the seed count for its age as its own calls do.
    const shownAnswers =
      oks.length > 0 && overview
        ? [...oks, ...okOf([assembly.overview!.outcome])]
        : oks;
    const fetchedAt =
      shownAnswers.length > 0
        ? new Date(Math.min(...shownAnswers.map((o) => o.fetchedAt.getTime())))
        : null;
    return {
      seed: seed.seed,
      overview,
      rows,
      requested: seed.requested,
      returned: seed.rows.length,
      cached: oks.length > 0 && oks.every((o) => o.cached),
      // The seed's own calls and its share of its batch's local calls, so the
      // seeds add up to the run.
      costUsd: roundCost(
        costOf(seed.outcomes) +
          costOf(seed.local?.outcomes ?? []) /
            Math.max(1, seed.local?.batchSeeds.length ?? 1),
      ),
      fetchedAt: fetchedAt ? fetchedAt.toISOString() : null,
      stale: shownAnswers.some((o) => o.stale),
      ...(seed.notice ? { notice: seed.notice } : {}),
      ...(seed.notice === "partial" && partialFailure
        ? { partialError: errorInfo(partialFailure) }
        : {}),
      ...(seed.error ? { error: errorInfo(seed.error) } : {}),
    };
  });

  const overviewError =
    assembly.overview?.outcome.kind === "error"
      ? errorInfo(assembly.overview.outcome.error)
      : null;
  return {
    coverage: r.market.coverage,
    market: marketOf(r),
    clickstream: r.clickstream,
    amountsVisible: true,
    // Everything this run paid: answers and billed failures alike.
    costUsd: roundCost(costOf(allOutcomes(assembly))),
    seeds,
    ...(overviewError ? { overviewError } : {}),
    ...(localError ? { localVolumeError: errorInfo(localError) } : {}),
  };
}

/** Seeds that cannot be opened from the cache: failed, or an answer is missing. */
function incompleteSeedsOf(assembly: Assembly): string[] {
  return assembly.seeds
    .filter(
      (seed) =>
        seed.error ||
        !seed.complete ||
        seedOutcomes(seed).some((o) => o.kind !== "ok"),
    )
    .map((seed) => seed.seed);
}

/**
 * The batches of this run, then the earlier ones that still carry a seed this
 * run bought no batch for (its calls failed): that is where its old local
 * volumes are.
 */
function keptBatches(
  seeds: readonly string[],
  bought: string[][],
  earlier: readonly string[][],
): string[][] {
  const covered = new Set(bought.flat());
  return [
    ...bought,
    ...earlier.filter(
      (batch) =>
        batch.every((name) => seeds.includes(name)) &&
        batch.some((name) => !covered.has(name)),
    ),
  ];
}

async function recordKeywordSearch(
  r: ResolvedSearch,
  assembly: Assembly,
  built: BuiltResult,
  earlierBatches: readonly string[][],
): Promise<string> {
  const params = storedParams(r);
  const cachedUntil = cachedUntilOf(assembly);
  const identity = searchIdentity(params);
  const row = await recordSearch({
    projectId: r.project.id,
    actor: r.actor,
    kind: KEYWORD_RESEARCH_KIND,
    params: {
      ...params,
      cachedUntil: cachedUntil?.toISOString() ?? null,
      incompleteSeeds: incompleteSeedsOf(assembly),
      // The local volume batches that were answered in full, so reopening
      // and a retry ask for the same calls.
      localBatches: keptBatches(r.seeds, assembly.localBatches, earlierBatches),
    },
    identity,
    label: params.seeds.join(", "),
    resultRows: built.seeds.reduce((sum, seed) => sum + seed.returned, 0),
    costUsd: built.costUsd,
    // Without a stored answer of some seed there is nothing to open: keeping
    // the overview alone would list the search as viewable.
    answerKeys: assembly.seeds.some((seed) =>
      okOf(seed.outcomes).some((o) => o.answerKey !== null),
    )
      ? answerKeysOf(assembly)
      : [],
  });
  return row.cuid;
}

/**
 * Runs a search: one call per seed and source through the gateway (cache, cost
 * ledger, spend guard), then the history row. `maxCostUsd` is the most the
 * caller agrees to pay for the whole run, normally the `maxUsd` of the estimate
 * it was shown.
 *
 * Everything is checked before the first call: a worst case above
 * `maxCostUsd` is 422 `cost_above_max`, a project or instance over its limit is
 * 402 `spend_limit_reached`, and nothing is sent in either case. During the
 * run the same maximum is one budget shared by all calls. A seed whose calls
 * fail carries its error and the other seeds go on; when every seed failed the
 * first failure is raised as it is, after the history row was written if
 * anything was paid on the way.
 */
export async function runKeywordResearch(
  actor: Actor,
  projectCuid: string,
  input: KeywordResearchInput,
  options: CostCeiling = {},
): Promise<KeywordResearchResult> {
  return hidingAmounts(actor, async () => {
    const { search, ...built } = await runSearch(
      actor,
      projectCuid,
      input,
      options,
    );
    return { search, ...(await shownResult(actor, built)) };
  });
}

/** The run itself, with the real figures. */
async function runSearch(
  actor: Actor,
  projectCuid: string,
  input: KeywordResearchInput,
  options: CostCeiling,
): Promise<KeywordResearchResult> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.spend",
  );
  const r = await resolveSearch(actor, project, input);

  const storedBatches = await storedBatchesOf(r);
  const estimate = await estimateResolved(r, storedBatches);
  const maxCostUsd = await agreedCeiling(actor, options, () => estimate);
  if (maxCostUsd !== undefined && estimate.maxUsd > maxCostUsd + 1e-9) {
    throw new CostAboveMaxError(estimate.maxUsd, maxCostUsd);
  }
  if (estimate.maxUsd > 0) {
    assertProviderConfigured();
    await checkSpend(spendContext(r), estimate, {
      maxCostUsd,
      class: "adhoc",
    });
  }

  const assembly = await assemble(r, runExecutor({ maxCostUsd }), {
    localBatches: storedBatches,
  });
  const built = await buildSeeds(r, assembly);
  const allFailed = assembly.seeds.every((seed) => seed.error);
  // A failed run that paid nothing leaves no trace. One that paid (a billed
  // failure, or a seed that answered before the others failed) is recorded
  // with what it cost, so the money does not vanish from the history.
  if (allFailed && built.costUsd === 0) throw assembly.seeds[0]!.error!;

  const cuid = await recordKeywordSearch(r, assembly, built, storedBatches);
  if (allFailed) throw assembly.seeds[0]!.error!;
  return { search: { cuid }, ...built };
}

function summaryOf(
  row: researchSearchRepo.ResearchSearchRow,
  now: Date,
  showAmounts: boolean,
  hasAnswers: boolean,
): KeywordResearchSearchSummary {
  const params = row.params as StoredSearchParams & {
    cachedUntil?: string | null;
    incompleteSeeds?: string[];
  };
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
    costUsd: showAmounts ? row.costUsd : null,
    createdAt: row.createdAt.toISOString(),
    lastOpenedAt: row.lastRunAt.toISOString(),
    cachedUntil:
      until && until.getTime() > now.getTime() ? until.toISOString() : null,
    viewable: hasAnswers || (until !== null && until.getTime() > now.getTime()),
    incompleteSeeds: params.incompleteSeeds ?? [],
  };
}

/** The 20 newest searches of the project. */
export async function listResearchSearches(
  actor: Actor,
  projectCuid: string,
): Promise<KeywordResearchSearchSummary[]> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  const rows = await researchSearchRepo.listNewest(
    project.id,
    KEYWORD_RESEARCH_KIND,
    RESEARCH_HISTORY_LIMIT,
  );
  const now = new Date();
  const showAmounts = await amountsVisibleTo(actor);
  const kept = await answerRepo.searchIdsWithAnswers(rows.map((row) => row.id));
  return rows.map((row) => summaryOf(row, now, showAmounts, kept.has(row.id)));
}

export type OpenedSearch =
  | {
      expired: false;
      result: KeywordResearchResult;
      /**
       * What is not stored and what asking for it again would cost.
       * Null when everything is shown.
       *
       * - `seeds`: seeds with no answer stored (they failed, or their answers
       *   are gone); not in `result`.
       * - `partial`: seeds that are shown with the rows of the answers that
       *   are stored, while another of their calls has none.
       * - `localVolumes`: seeds that are shown with their national rows, but
       *   whose local volumes (city or region search) are missing, for example
       *   because that call failed: their local cells are empty.
       * - `overview`: the seed overview has no answer (it failed, or is gone).
       */
      missing: {
        seeds: string[];
        partial: string[];
        localVolumes: string[];
        overview: boolean;
        estimate: ShownAmounts<KeywordResearchEstimate>;
      } | null;
    }
  | {
      expired: true;
      search: { cuid: string };
      estimate: ShownAmounts<KeywordResearchEstimate>;
    };

/**
 * Reopens a search from its stored answers, also after their cache time (then
 * the seed says `stale`). Judged seed by seed: every seed with a stored answer
 * of its own calls is shown, `cached` and free; with notice `partial` when
 * another of those calls has none (listed in `missing.partial`), and with empty
 * local cells when its local volumes are missing (`missing.localVolumes`). The
 * others are listed in `missing.seeds`, and a missing overview in
 * `missing.overview`, with the price of asking again. Only when no seed can be
 * shown the answer is `expired`. A read never pays and never calls the
 * provider.
 *
 * `onlySeed` asks for one seed alone (export, kept metrics): the other seeds
 * of the search are not looked at (but those of its local batch, which carries
 * its volumes), and when that seed has no answer the result is `expired`.
 *
 * `readOnly` neither keeps the answers under the search nor moves it up the
 * history, for a read inside another write: a link that cannot be written
 * would abort the surrounding transaction.
 */
export async function openResearchSearch(
  actor: Actor,
  projectCuid: string,
  searchCuid: string,
  options: { onlySeed?: string; readOnly?: boolean } = {},
): Promise<OpenedSearch> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  // An id that cannot be one (control characters, a NUL byte Postgres refuses)
  // is a search that does not exist, not a database error.
  const row = SEARCH_CUID.test(searchCuid)
    ? await researchSearchRepo.findByCuid(project.id, searchCuid)
    : null;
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
  if (options.onlySeed !== undefined && !r.seeds.includes(options.onlySeed)) {
    throw new ServiceError(404, "Seed not found in this search");
  }
  const read = {
    onlySeed: options.onlySeed,
    localBatches: localBatchesOf(row.params),
  };
  const assembly = await assemble(r, storedExecutor, {
    ...read,
    overlapBatches: true,
  });
  /**
   * The price of asking again for these seeds, from the live cache only: an
   * expired answer that is shown here still has to be paid again.
   */
  const priceOf = async (seeds: readonly SeedAssembly[] | "all") => {
    const live = await assemble(r, peekExecutor, read);
    const names =
      seeds === "all" ? null : new Set(seeds.map((seed) => seed.seed));
    return shownResearchEstimate(
      actor,
      estimateOf(r, {
        ...live,
        seeds: names
          ? live.seeds.filter((seed) => names.has(seed.seed))
          : live.seeds,
      }),
    );
  };
  // A seed is shown once any of its own answers is there: its rows were paid
  // for. Other calls and local volumes may still be missing (a call failed).
  const isShown = (seed: SeedAssembly) =>
    seed.primaryComplete || okOf(seed.outcomes).length > 0;
  const shown = assembly.seeds.filter(isShown);
  const missingSeeds = assembly.seeds.filter((seed) => !isShown(seed));
  if (shown.length === 0) {
    return {
      expired: true,
      search: { cuid: row.cuid },
      estimate: await priceOf("all"),
    };
  }
  if (!options.readOnly) {
    await researchSearchRepo.touch(row.id);
    await linkSearchAnswers(project.id, row.id, answerKeysOf(assembly));
  }
  const built = await buildSeeds(r, { ...assembly, seeds: shown });
  const partial = shown.filter((seed) => !seed.primaryComplete);
  // A country search has no local volumes to miss.
  const localMissing = shown.filter(
    (seed) => !seed.complete && (seed.primaryComplete || seed.local !== null),
  );
  const overviewMissing = assembly.overview?.outcome.kind === "missing";
  const nothingMissing =
    missingSeeds.length === 0 &&
    partial.length === 0 &&
    localMissing.length === 0 &&
    !overviewMissing;
  return {
    expired: false,
    result: {
      search: { cuid: row.cuid },
      ...(await shownResult(actor, built)),
    },
    missing: nothingMissing
      ? null
      : {
          seeds: missingSeeds.map((seed) => seed.seed),
          partial: partial.map((seed) => seed.seed),
          localVolumes: localMissing.map((seed) => seed.seed),
          overview: overviewMissing,
          estimate: await priceOf([
            ...missingSeeds,
            ...partial,
            ...localMissing,
          ]),
        },
  };
}
