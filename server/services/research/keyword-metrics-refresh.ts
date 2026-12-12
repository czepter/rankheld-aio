import { randomUUID } from "node:crypto";
import { setTimeout as sleepMs } from "node:timers/promises";

import { componentLogger } from "#server/infra/logger";
import * as keywordMetricsRefreshRepo from "#server/repositories/keyword-metrics-refresh.repo";
import type {
  KeywordMetricsRefreshBatch,
  KeywordMetricsRefreshRow,
} from "#server/repositories/keyword-metrics-refresh.repo";
import * as projectKeywordMetricRepo from "#server/repositories/project-keyword-metric.repo";
import type { ProjectRow } from "#server/repositories/project.repo";
import * as savedKeywordRepo from "#server/repositories/saved-keyword.repo";
import type { MarketKey } from "#server/repositories/saved-keyword.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import { asSystem, isSystemContext, type Actor } from "#server/services/context";
import { ServiceError } from "#server/services/errors";
import { publishProjectEvent } from "#server/services/events/project-events";
import {
  findProjectByIdAsSystem,
  requireOwnedProject,
} from "#server/services/projects/ownership";
import type { ProviderCallFunction } from "#server/services/provider/calls";
import {
  fetchAdsSearchVolume,
  fetchKeywordOverview,
} from "#server/services/provider/calls/keyword-research";
import { adsAcceptsKeyword } from "#server/services/provider/calls/keyword-research-price";
import type {
  AdsKeywordRow,
  KeywordListAnswer,
  ProviderKeywordRow,
} from "#server/services/provider/calls/keyword-research-parse";
import { assertProviderConfigured } from "#server/services/provider/configured";
import type { ProviderCallContext } from "#server/services/provider/types";
import { checkSpend } from "#server/services/spend/check";
import { queues } from "#server/workers/queues";
import type { CostEstimate } from "~~/shared/utils/cost-estimate";
import { roundLedgerUsd } from "~~/shared/utils/cost-estimate";
import type {
  RefreshEstimate,
  RefreshInput,
  RefreshRunDto,
  RefreshTarget,
  StartRefreshResult,
} from "~~/shared/types/saved-keywords";
import {
  LABS_OVERVIEW_KEYWORDS_PER_CALL,
  ADS_VOLUME_KEYWORDS_PER_CALL,
} from "~~/shared/utils/serp-cost-prices";
import {
  MAX_SAVED_KEYWORDS_PER_REQUEST,
  METRICS_FRESH_HOURS,
} from "~~/shared/utils/saved-keywords";

import { resolveMarket } from "./keyword-research-input";

const log = componentLogger("keywordMetricsRefresh");

/** A run no job has touched for this long is abandoned and no longer blocks the project. */
export const REFRESH_STALE_MINUTES = 30;
/** Waits for a throttled call (`provider_busy`) before the run gives up. */
const BUSY_WAIT_MS = 6000;
const BUSY_MAX_WAITS = 200;

/** The overview endpoint takes terms up to 80 characters and 10 words. */
const OVERVIEW_MAX_CHARS = 80;
const OVERVIEW_MAX_WORDS = 10;

function overviewAcceptsKeyword(keyword: string): boolean {
  return (
    keyword.length <= OVERVIEW_MAX_CHARS &&
    keyword.split(" ").length <= OVERVIEW_MAX_WORDS
  );
}

const FEATURE = "keyword_metrics" as const;

function callContext(actor: Actor, projectCuid: string): ProviderCallContext {
  return { actor, projectCuid, feature: FEATURE };
}

function spendContext(actor: Actor, project: ProjectRow) {
  return {
    projectId: project.id,
    userId: isSystemContext(actor) ? null : actor,
    actorReason: isSystemContext(actor) ? actor.reason : null,
    feature: FEATURE,
  };
}

// ---------------------------------------------------------------------------
// Plan
// ---------------------------------------------------------------------------

export type RefreshPlan = {
  batches: KeywordMetricsRefreshBatch[];
  /** Keywords the batches carry. */
  toFetch: number;
  skippedFresh: number;
  unsupported: number;
};

function marketOf(key: MarketKey): string {
  return `${key.locationCode}|${key.languageCode}`;
}

/**
 * Turns (keyword, market) pairs into provider batches. Per market:
 * keywords whose metrics are younger than 24 hours are left out
 * (`skippedFresh`), so two clicks do not pay twice; terms the endpoint would
 * refuse are left out (`unsupported`); the rest go in batches of 700 (Labs
 * overview) or 1,000 (Google Ads, markets without Labs coverage).
 */
export async function planRefresh(
  project: ProjectRow,
  keys: readonly MarketKey[],
): Promise<RefreshPlan> {
  const markets = new Map<string, Map<string, MarketKey>>();
  for (const key of keys) {
    const market = markets.get(marketOf(key)) ?? new Map<string, MarketKey>();
    market.set(key.normalizedKeyword, key);
    markets.set(marketOf(key), market);
  }

  const freshAfter = Date.now() - METRICS_FRESH_HOURS * 3600_000;
  const plan: RefreshPlan = { batches: [], toFetch: 0, skippedFresh: 0, unsupported: 0 };

  for (const market of markets.values()) {
    const sample = market.values().next().value as MarketKey;
    const { locationCode, languageCode } = sample;
    const normalized = [...market.keys()];

    let resolved;
    try {
      resolved = await resolveMarket(project, { locationCode, languageCode });
    } catch (error) {
      if (error instanceof ServiceError && error.statusCode === 400) {
        plan.unsupported += normalized.length;
        continue;
      }
      throw error;
    }

    const fetched = new Map(
      (
        await projectKeywordMetricRepo.listForKeywords(
          project.id,
          locationCode,
          languageCode,
          normalized,
        )
      ).map((row) => [row.normalizedKeyword, row.fetchedAt]),
    );
    const stale = normalized.filter((keyword) => {
      const at = fetched.get(keyword);
      return !(at && at.getTime() > freshAfter);
    });
    plan.skippedFresh += normalized.length - stale.length;

    const accepts =
      resolved.coverage === "full" ? overviewAcceptsKeyword : adsAcceptsKeyword;
    const fetchable = stale.filter(accepts);
    plan.unsupported += stale.length - fetchable.length;

    const size =
      resolved.coverage === "full"
        ? LABS_OVERVIEW_KEYWORDS_PER_CALL
        : ADS_VOLUME_KEYWORDS_PER_CALL;
    for (let i = 0; i < fetchable.length; i += size) {
      plan.batches.push({
        locationCode,
        languageCode,
        nationalLocationCode: resolved.nationalLocationCode,
        coverage: resolved.coverage,
        isLocal: resolved.isLocal,
        keywords: fetchable.slice(i, i + size),
      });
    }
    plan.toFetch += fetchable.length;
  }
  return plan;
}

type BatchCalls = {
  overview: { keywords: string[]; locationCode: number; languageCode: string } | null;
  ads: { keywords: string[]; locationCode: number; languageCode: string } | null;
};

/**
 * The provider calls of a batch. Full coverage: the Labs overview in the
 * market's country; for a city or region also the local volume from Google
 * Ads. Basic coverage: Google Ads only, in the picked location. A call with no
 * keywords is never made.
 */
function callsOf(batch: KeywordMetricsRefreshBatch): BatchCalls {
  const adsKeywords = batch.keywords.filter(adsAcceptsKeyword);
  const ads =
    (batch.coverage === "basic" || batch.isLocal) && adsKeywords.length > 0
      ? {
          keywords: adsKeywords,
          locationCode: batch.locationCode,
          languageCode: batch.languageCode,
        }
      : null;
  const overviewKeywords = batch.keywords.filter(overviewAcceptsKeyword);
  const overview =
    batch.coverage === "full" && overviewKeywords.length > 0
      ? {
          keywords: overviewKeywords,
          locationCode: batch.nationalLocationCode,
          languageCode: batch.languageCode,
        }
      : null;
  return { overview, ads };
}

// ---------------------------------------------------------------------------
// Estimate
// ---------------------------------------------------------------------------

async function estimatePlan(
  actor: Actor,
  project: ProjectRow,
  plan: RefreshPlan,
): Promise<RefreshEstimate> {
  const ctx = callContext(actor, project.cuid);
  let expectedUsd = 0;
  let maxUsd = 0;
  let units = 0;
  let pricesAsOf: string | null | undefined;
  const assumptions = new Map<string, CostEstimate["assumptions"][number]>();
  const add = (estimate: CostEstimate) => {
    expectedUsd += estimate.expectedUsd;
    maxUsd += estimate.maxUsd;
    units += estimate.units;
    pricesAsOf ??= estimate.pricesAsOf;
    for (const assumption of estimate.assumptions) {
      assumptions.set(`${assumption.key}${JSON.stringify(assumption.params ?? {})}`, assumption);
    }
  };
  // A refresh always asks the provider (`cache: "refresh"`), so the estimate is
  // the price of the call. `estimate()` reports 0 when an identical answer is
  // cached; a refresh batch only repeats a cached one when its keywords' metrics
  // were deleted within 24 hours, and the per-call `maxCostUsd` still holds.
  for (const batch of plan.batches) {
    const calls = callsOf(batch);
    if (calls.overview) add(await fetchKeywordOverview.estimate(ctx, calls.overview));
    if (calls.ads) add(await fetchAdsSearchVolume.estimate(ctx, calls.ads));
  }
  return {
    expectedUsd: roundLedgerUsd(expectedUsd),
    maxUsd: roundLedgerUsd(maxUsd),
    units,
    assumptions: [...assumptions.values()],
    ...(pricesAsOf !== undefined ? { pricesAsOf } : {}),
    keywords: plan.toFetch,
    skippedFresh: plan.skippedFresh,
    unsupported: plan.unsupported,
    batches: plan.batches.length,
  };
}

async function resolveKeys(
  project: ProjectRow,
  input: RefreshInput,
): Promise<MarketKey[]> {
  let ids: number[] | null = null;
  if (input.scope === "selection") {
    ids = [...new Set(input.ids ?? [])];
    if (ids.length === 0) {
      throw new ServiceError(400, "A selection needs ids", { code: "ids_required" });
    }
    if (ids.length > MAX_SAVED_KEYWORDS_PER_REQUEST) {
      throw new ServiceError(
        400,
        `At most ${MAX_SAVED_KEYWORDS_PER_REQUEST} ids per request`,
        { code: "too_many_ids" },
      );
    }
  }
  return input.target === "saved"
    ? savedKeywordRepo.listMarketKeys(project.id, ids)
    : trackedKeywordRepo.listMarketKeys(project.id, ids);
}

/** What a refresh would cost. No provider call, no write. */
export async function estimateMetricsRefresh(
  actor: Actor,
  projectCuid: string,
  input: RefreshInput,
): Promise<RefreshEstimate> {
  const project = await requireOwnedProject(actor, projectCuid);
  const plan = await planRefresh(project, await resolveKeys(project, input));
  return estimatePlan(actor, project, plan);
}

/** The price of fetching metrics for given keywords, for the import preview. */
export async function estimateRefreshForKeys(
  actor: Actor,
  project: ProjectRow,
  keys: readonly MarketKey[],
): Promise<RefreshEstimate> {
  return estimatePlan(actor, project, await planRefresh(project, keys));
}

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

export function toRunDto(row: KeywordMetricsRefreshRow): RefreshRunDto {
  return {
    cuid: row.cuid,
    target: row.target as RefreshTarget,
    status: row.status as RefreshRunDto["status"],
    total: row.total,
    done: row.done,
    failed: row.failed,
    skippedFresh: row.skippedFresh,
    errorCode: row.errorCode,
    createdAt: row.createdAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString() ?? null,
  };
}

function refreshOpenError(): ServiceError {
  return new ServiceError(409, "A refresh is already running for this project", {
    code: "refresh_open",
  });
}

async function publishRun(
  projectId: number,
  row: Pick<
    KeywordMetricsRefreshRow,
    "cuid" | "status" | "done" | "total" | "failed"
  >,
): Promise<void> {
  await publishProjectEvent(
    projectId,
    {
      type: "keyword-metrics-refresh",
      timestamp: new Date().toISOString(),
      metadata: {
        run_cuid: row.cuid,
        status: row.status as RefreshRunDto["status"],
        done: row.done,
        total: row.total,
        failed: row.failed,
      },
    },
    { persist: false },
  );
}

export type CheckedRefresh = { plan: RefreshPlan; estimate: RefreshEstimate };

/**
 * Everything that can refuse a refresh, without writing or calling the
 * provider: nothing to fetch, a run that is open already (409
 * `refresh_open`), the provider not configured, the spend limits and the
 * ceiling. The import runs this before it writes any row.
 */
export async function checkRefresh(
  actor: Actor,
  project: ProjectRow,
  keys: readonly MarketKey[],
  options: { maxCostUsd?: number } = {},
): Promise<CheckedRefresh> {
  const plan = await planRefresh(project, keys);
  const estimate = await estimatePlan(actor, project, plan);
  if (plan.toFetch === 0) return { plan, estimate };

  await keywordMetricsRefreshRepo.failStale(project.id, REFRESH_STALE_MINUTES);
  if (await keywordMetricsRefreshRepo.findOpen(project.id)) throw refreshOpenError();
  if (estimate.maxUsd > 0) {
    assertProviderConfigured();
    await checkSpend(spendContext(actor, project), estimate, {
      maxCostUsd: options.maxCostUsd,
      class: "adhoc",
    });
  }
  return { plan, estimate };
}

/** Creates the run of a checked plan and queues its job. */
export async function launchRefresh(
  actor: Actor,
  project: ProjectRow,
  target: RefreshTarget,
  checked: CheckedRefresh,
  options: { maxCostUsd?: number } = {},
): Promise<StartRefreshResult> {
  const { plan } = checked;
  if (plan.toFetch === 0) {
    return { started: false, run: null, skippedFresh: plan.skippedFresh };
  }
  const run = await keywordMetricsRefreshRepo.insertIfNoneOpen({
    projectId: project.id,
    createdByUserId: isSystemContext(actor) ? null : actor,
    target,
    maxCostUsd: options.maxCostUsd ?? null,
    batches: plan.batches,
    total: plan.toFetch,
    skippedFresh: plan.skippedFresh,
  });
  if (!run) throw refreshOpenError();

  try {
    await queues.keywordMetricsRefresh.add(
      "keyword-metrics-refresh",
      { runId: run.id, projectId: project.id },
      { jobId: `keyword-metrics-refresh-${run.cuid}` },
    );
  } catch (error) {
    log.error({ err: error, runId: run.id }, "could not queue a metric refresh");
    await keywordMetricsRefreshRepo.finish(run.id, null, {
      status: "failed",
      errorCode: "enqueue_failed",
    });
    throw new ServiceError(503, "The refresh could not be queued");
  }
  await publishRun(project.id, run);
  return { started: true, run: toRunDto(run), skippedFresh: plan.skippedFresh };
}

/**
 * Checks the limits and the ceiling up front, creates the run and queues the
 * job. Nothing is sent to the provider here. One open run per project: a
 * second request is 409 `refresh_open`.
 */
export async function startRefreshForKeys(
  actor: Actor,
  project: ProjectRow,
  target: RefreshTarget,
  keys: readonly MarketKey[],
  options: { maxCostUsd?: number } = {},
): Promise<StartRefreshResult> {
  const checked = await checkRefresh(actor, project, keys, options);
  return launchRefresh(actor, project, target, checked, options);
}

/** Starts a refresh for a selection or for all saved or tracked keywords. */
export async function startMetricsRefresh(
  actor: Actor,
  projectCuid: string,
  input: RefreshInput & { maxCostUsd?: number },
): Promise<StartRefreshResult> {
  const project = await requireOwnedProject(actor, projectCuid);
  const keys = await resolveKeys(project, input);
  return startRefreshForKeys(actor, project, input.target, keys, {
    maxCostUsd: input.maxCostUsd,
  });
}

/** The open run of the project, else its newest. */
export async function getMetricsRefresh(
  actor: Actor,
  projectCuid: string,
): Promise<RefreshRunDto | null> {
  const project = await requireOwnedProject(actor, projectCuid);
  const row = await keywordMetricsRefreshRepo.findCurrent(project.id);
  return row ? toRunDto(row) : null;
}

// ---------------------------------------------------------------------------
// Run (worker)
// ---------------------------------------------------------------------------

export type RefreshDependencies = {
  sleep: (ms: number) => Promise<unknown>;
  publish: typeof publishRun;
};

const defaultDependencies: RefreshDependencies = {
  sleep: (ms) => sleepMs(ms),
  publish: publishRun,
};

/** Errors that end the run: every further batch would fail the same way. */
function stopsRun(error: ServiceError): boolean {
  const code = typeof error.data?.code === "string" ? error.data.code : null;
  return (
    error.statusCode === 404 ||
    code === "spend_limit_reached" ||
    code === "cost_above_max" ||
    code === "provider_not_configured" ||
    code === "provider_out_of_balance"
  );
}

/**
 * The provider throttles live Google Ads calls. A throttled call was not sent,
 * so it is waited for and sent again; it is not a failure and never billed.
 */
function isBusy(error: unknown): boolean {
  return error instanceof ServiceError && error.data?.code === "provider_busy";
}

class OutcomeUnknown extends Error {}

type CallResult<D> = { data: D; costUsd: number; fetchedAt: Date };

/**
 * One call of a batch. Normally: the gateway call with `cache: "refresh"`,
 * waiting while the provider is busy. When the batch was left in flight by a
 * delivery that died, the call may have been billed already and is NEVER sent
 * again: the cached answer of that call is used when it is newer than the run,
 * otherwise the outcome is unknown and the batch fails.
 */
async function callOnce<P, D>(
  fn: ProviderCallFunction<P, D>,
  ctx: ProviderCallContext,
  params: P,
  options: { maxCostUsd?: number; resumeSince: Date | null },
  deps: RefreshDependencies,
  touch: () => Promise<boolean>,
): Promise<CallResult<D>> {
  if (options.resumeSince) {
    const hit = await fn.peek(ctx, params);
    if (hit && hit.fetchedAt.getTime() >= options.resumeSince.getTime()) {
      return { data: hit.data, costUsd: 0, fetchedAt: hit.fetchedAt };
    }
    throw new OutcomeUnknown("a possibly billed call is not sent twice");
  }
  for (let waits = 0; ; waits += 1) {
    try {
      const result = await fn(ctx, params, {
        cache: "refresh",
        ...(options.maxCostUsd !== undefined ? { maxCostUsd: options.maxCostUsd } : {}),
      });
      return { data: result.data, costUsd: result.costUsd, fetchedAt: result.fetchedAt };
    } catch (error) {
      if (!isBusy(error) || waits >= BUSY_MAX_WAITS) throw error;
      await deps.sleep(BUSY_WAIT_MS);
      // The run is alive while it waits: keep it from looking abandoned.
      if (!(await touch())) throw new OutcomeUnknown("another delivery owns the run");
    }
  }
}

type MetricsWrite = Parameters<typeof projectKeywordMetricRepo.upsertMany>[0][number];

/** Calls the provider for one batch and builds its metric rows. Writes nothing. */
async function fetchBatch(
  batch: KeywordMetricsRefreshBatch,
  ctx: ProviderCallContext,
  projectId: number,
  options: { maxCostUsd?: number; resumeSince: Date | null },
  deps: RefreshDependencies,
  touch: () => Promise<boolean>,
): Promise<{ rows: MetricsWrite[]; costUsd: number }> {
  const calls = callsOf(batch);
  let costUsd = 0;
  let fetchedAt: Date | null = null;
  const track = (result: CallResult<unknown>) => {
    costUsd += result.costUsd;
    if (!fetchedAt || result.fetchedAt < fetchedAt) fetchedAt = result.fetchedAt;
  };

  const overview = new Map<string, ProviderKeywordRow>();
  if (calls.overview) {
    const result = await callOnce<unknown, KeywordListAnswer>(
      fetchKeywordOverview as ProviderCallFunction<unknown, KeywordListAnswer>,
      ctx,
      { ...calls.overview, clickstream: false },
      { ...options, maxCostUsd: remaining(options.maxCostUsd, costUsd) },
      deps,
      touch,
    );
    track(result);
    for (const row of result.data.rows) overview.set(row.normalizedKeyword, row);
  }
  const ads = new Map<string, AdsKeywordRow>();
  if (calls.ads) {
    const result = await callOnce<unknown, AdsKeywordRow[]>(
      fetchAdsSearchVolume as ProviderCallFunction<unknown, AdsKeywordRow[]>,
      ctx,
      calls.ads,
      { ...options, maxCostUsd: remaining(options.maxCostUsd, costUsd) },
      deps,
      touch,
    );
    track(result);
    for (const row of result.data) ads.set(row.normalizedKeyword, row);
  }

  const at = fetchedAt ?? new Date();
  const rows = batch.keywords.map((keyword): MetricsWrite => {
    const labs = overview.get(keyword);
    const local = batch.coverage === "basic" || batch.isLocal;
    // City, region and basic markets take volume, CPC and competition from the
    // local Google Ads answer; a keyword without one stays empty, never national.
    const volumeSource = local ? ads.get(keyword) : labs;
    const intent = labs?.intent ?? null;
    return {
      projectId,
      normalizedKeyword: keyword,
      locationCode: batch.locationCode,
      languageCode: batch.languageCode,
      volume: volumeSource?.volume ?? null,
      cpc: volumeSource?.cpc ?? null,
      competition: volumeSource?.competition ?? null,
      difficulty: labs?.difficulty ?? null,
      intent,
      intentSource: intent === null ? null : "provider",
      monthlySearches: volumeSource?.monthlySearches ?? null,
      nationalLocationCode: batch.nationalLocationCode,
      clickstream: false,
      fetchedAt: at,
    };
  });
  return { rows, costUsd };
}

function remaining(maxCostUsd: number | undefined, spent: number): number | undefined {
  return maxCostUsd === undefined ? undefined : Math.max(0, maxCostUsd - spent);
}

/**
 * The job of one run. Batches go one after the other; each is recorded as soon
 * as it is written, so a job that is delivered again continues with the next
 * batch. The batch that was in flight when a delivery died is never sent a
 * second time (see `callOnce`).
 *
 * A batch that fails counts its keywords as failed and the run goes on; an
 * error that every batch would hit (limit reached, balance, project gone) ends
 * the run with that code and counts the rest as failed. A throttled call waits.
 */
export async function runKeywordMetricsRefresh(
  runId: number,
  dependencies: Partial<RefreshDependencies> = {},
): Promise<RefreshRunDto | null> {
  const deps = { ...defaultDependencies, ...dependencies };
  const token = randomUUID();
  const run = await keywordMetricsRefreshRepo.claim(runId, token);
  if (!run) return null;

  const actor: Actor = run.createdByUserId ?? asSystem("keyword-metrics-refresh");
  const project = await findProjectByIdAsSystem(
    asSystem("keyword-metrics-refresh"),
    run.projectId,
  );
  if (!project) {
    const finished = await keywordMetricsRefreshRepo.finish(run.id, token, {
      status: "failed",
      errorCode: "project_not_found",
      failedDelta: run.total - run.done - run.failed,
    });
    return finished ? toRunDto(finished) : null;
  }
  const ctx = callContext(actor, project.cuid);
  const snapshot = () => ({
    cuid: run.cuid,
    status: "running" as const,
    done: progress.done,
    total: run.total,
    failed: progress.failed,
  });
  const progress = { done: run.done, failed: run.failed, cost: run.costUsd };
  let stopCode: string | null = null;
  const touch = () => keywordMetricsRefreshRepo.markInFlight(run.id, token, current);
  let current = run.nextBatch;

  for (; current < run.batches.length; current += 1) {
    const batch = run.batches[current]!;
    const resumeSince =
      run.inFlightBatch === current ? (run.startedAt ?? new Date(0)) : null;
    if (!(await keywordMetricsRefreshRepo.markInFlight(run.id, token, current))) {
      return null; // another delivery owns the run now
    }
    let doneDelta = 0;
    let failedDelta = 0;
    let costDelta = 0;
    try {
      const { rows, costUsd } = await fetchBatch(
        batch,
        ctx,
        project.id,
        {
          maxCostUsd: remaining(run.maxCostUsd ?? undefined, progress.cost),
          resumeSince,
        },
        deps,
        touch,
      );
      await projectKeywordMetricRepo.upsertMany(rows);
      doneDelta = batch.keywords.length;
      costDelta = costUsd;
    } catch (error) {
      failedDelta = batch.keywords.length;
      if (error instanceof ServiceError && stopsRun(error)) {
        stopCode = typeof error.data?.code === "string" ? error.data.code : `http_${error.statusCode}`;
      } else if (error instanceof OutcomeUnknown) {
        log.warn({ runId, batch: current }, "batch outcome unknown, not sent again");
      } else {
        log.warn({ err: error, runId, batch: current }, "metric batch failed");
      }
    }
    progress.done += doneDelta;
    progress.failed += failedDelta;
    progress.cost += costDelta;
    const kept = await keywordMetricsRefreshRepo.finishBatch(run.id, token, {
      nextBatch: current + 1,
      doneDelta,
      failedDelta,
      costDelta,
    });
    if (!kept) return null;
    await deps.publish(project.id, snapshot());
    if (stopCode) {
      current += 1;
      break;
    }
  }

  const notReached = run.batches
    .slice(current)
    .reduce((sum, batch) => sum + batch.keywords.length, 0);
  const finished = await keywordMetricsRefreshRepo.finish(run.id, token, {
    status: progress.done > 0 ? "completed" : "failed",
    errorCode: stopCode,
    failedDelta: notReached,
  });
  if (!finished) return null;
  await deps.publish(project.id, finished);
  return toRunDto(finished);
}
