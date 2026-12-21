import { componentLogger } from "#server/infra/logger";
import * as researchSearchRepo from "#server/repositories/research-search.repo";
import type { Actor } from "#server/services/context";
import { ServiceError } from "#server/services/errors";
import { RunBudget } from "#server/services/backlinks/run-budget";
import {
  billedUsdOf,
  failureCode,
  stopsTheRun,
  translateBacklinkFailure,
} from "#server/services/backlinks/gate";
import {
  badRequest,
  resolveBacklinkRequest,
  shownUsd,
  type BacklinkRequestInput,
  type BacklinkResolved,
} from "#server/services/backlinks/input";
import {
  isArchiveTarget,
  isOwnDomainOrBelow,
} from "#server/services/backlinks/own-domain";
import { writeSummarySnapshot } from "#server/services/backlinks/snapshots";
import {
  fetchBacklinkHistory,
  fetchBacklinkSummary,
} from "#server/services/provider/calls/backlinks";
import type {
  BacklinkHistoryAnswer,
  BacklinkSummaryAnswer,
} from "#server/services/provider/calls/backlinks-parse";
import type { BacklinkHistoryParams } from "#server/services/provider/calls/backlinks-request";
import type {
  ProviderCallEstimate,
  ProviderCallResult,
  ProviderStoredResult,
} from "#server/services/provider/types";
import { estimateBacklinkArchive } from "#server/services/backlinks/archive";
import { translator } from "~~/shared/utils/messages";
import type {
  BacklinkEstimateKind,
  BacklinkHistoryResult,
  BacklinkMissingPart,
  BacklinkOverviewResult,
  BacklinkPart,
  BacklinkSummaryResult,
  BacklinkTargetSummary,
} from "~~/shared/types/backlinks";
import {
  isBacklinkArchiveInterval,
  historyDateFrom,
  utcDayOf,
  type BacklinkArchiveInterval,
} from "~~/shared/utils/backlink-archive";
import { figuresOf } from "~~/shared/utils/backlink-figures";
import {
  BACKLINK_HISTORY_FROM,
  BACKLINK_HISTORY_MONTHS,
} from "~~/shared/utils/backlink-prices";
import { requireProjectAccess } from "#server/services/projects/access";

import de from "~~/i18n/locales/de";

import { hashSearchIdentity, recordSearch } from "./history";
import { linkSearchAnswers } from "./search-answers";
import {
  agreedCeiling,
  hideEstimate,
  hidingAmounts,
  type CostCeiling,
} from "#server/services/spend/owner-amounts";
import type { ShownAmounts } from "~~/shared/utils/cost-estimate";

const log = componentLogger("backlinkResearch");

/** Kind of the shared research history (`research_searches`). */
export const BACKLINK_RESEARCH_KIND = "backlinks";

export type BacklinkCallOptions = CostCeiling;

export type BacklinkSummaryInput = BacklinkRequestInput;
export type BacklinkHistoryInput = {
  target: string;
  scope?: BacklinkRequestInput["scope"];
};

export type BacklinkEstimateInput = BacklinkRequestInput & {
  kind: BacklinkEstimateKind;
  /** For `kind: "archive"`: the interval the user is about to choose. */
  interval?: BacklinkArchiveInterval;
};

function targetOf(r: BacklinkResolved): BacklinkTargetSummary {
  const { host, path, scope, display } = r.target;
  return { host, path, scope, display };
}

function historyParams(r: BacklinkResolved): BacklinkHistoryParams {
  return { host: r.target.host, dateFrom: BACKLINK_HISTORY_FROM };
}

/**
 * The price of a call; when a retry is held back after a billed failure (the
 * gateway would not send it), the price carries the `retryBlocked` assumption.
 */
async function withRetryBlocked<P>(
  call: {
    estimate(
      ctx: BacklinkResolved["ctx"],
      params: P,
    ): Promise<ProviderCallEstimate>;
    blocked(ctx: BacklinkResolved["ctx"], params: P): Promise<boolean>;
  },
  ctx: BacklinkResolved["ctx"],
  params: P,
): Promise<ProviderCallEstimate> {
  const estimate = await call.estimate(ctx, params);
  if (!estimate.cached && (await call.blocked(ctx, params))) {
    return {
      ...estimate,
      assumptions: [...estimate.assumptions, { key: "retryBlocked" }],
    };
  }
  return estimate;
}

/**
 * What a request would cost: no provider call and no write. 0 when the cache
 * would answer, marked `cached`. Validates exactly like the call itself, so an
 * estimate for a request the call would refuse is refused too.
 */
export async function estimateBacklinkRequest(
  actor: Actor,
  projectCuid: string,
  input: BacklinkEstimateInput,
): Promise<
  | ShownAmounts<ProviderCallEstimate>
  | Awaited<ReturnType<typeof estimateBacklinkArchive>>
> {
  switch (input.kind) {
    case "summary": {
      const r = await resolveBacklinkRequest(actor, projectCuid, input);
      return hideEstimate(
        await withRetryBlocked(fetchBacklinkSummary, r.ctx, {
          target: r.requestTarget,
          includeSpam: r.includeSpam,
        }),
        r.showAmounts,
      );
    }
    case "history": {
      const r = await resolveBacklinkRequest(actor, projectCuid, input, {
        history: true,
      });
      return hideEstimate(
        await withRetryBlocked(fetchBacklinkHistory, r.ctx, historyParams(r)),
        r.showAmounts,
      );
    }
    case "archive": {
      if (!isBacklinkArchiveInterval(input.interval)) {
        // Ownership first, so a foreign project never learns what is valid.
        await requireProjectAccess(actor, projectCuid, "project.spend");
        throw badRequest(
          "invalid_interval",
          "The interval is off, weekly or daily",
        );
      }
      return estimateBacklinkArchive(actor, projectCuid, input.interval);
    }
    default:
      await requireProjectAccess(actor, projectCuid, "project.spend");
      throw badRequest("invalid_kind", "Unknown kind of estimate");
  }
}

// ---------------------------------------------------------------------------
// One run: the paid parts of an action, one running budget over all of them.

type Done<D> = {
  data: D;
  costUsd: number;
  cached: boolean;
  fetchedAt: Date;
  ledgerEntryId: number;
  answerKey: string | null;
};

type RunOutcome = {
  summary?: Done<BacklinkSummaryAnswer>;
  history?: Done<BacklinkHistoryAnswer>;
  /** Failures per part, already translated for the caller. */
  failed: Map<BacklinkPart, unknown>;
};

function done<D>(result: ProviderCallResult<D>): Done<D> {
  return {
    data: result.data,
    costUsd: result.costUsd,
    cached: result.cached,
    fetchedAt: result.fetchedAt,
    ledgerEntryId: result.ledgerEntryId,
    answerKey: result.answerKey,
  };
}

/**
 * Runs the parts in order against one budget. What a call was charged,
 * billed failures included, comes off the budget before the next call. After
 * a failure that would hit the next part too (the account, a limit, a
 * timeout) nothing more is sent; the parts left are reported with that
 * failure's code.
 */
async function runParts(
  r: BacklinkResolved,
  parts: readonly BacklinkPart[],
  budget: RunBudget,
): Promise<RunOutcome> {
  const out: RunOutcome = { failed: new Map() };
  let stop: unknown = null;
  for (const part of parts) {
    if (stop !== null) {
      out.failed.set(part, stop);
      continue;
    }
    try {
      if (part === "summary") {
        const result = await fetchBacklinkSummary(
          r.ctx,
          { target: r.requestTarget, includeSpam: r.includeSpam },
          { maxCostUsd: budget.remaining() },
        );
        budget.add(result.costUsd);
        out.summary = done(result);
      } else {
        const result = await fetchBacklinkHistory(r.ctx, historyParams(r), {
          maxCostUsd: budget.remaining(),
        });
        budget.add(result.costUsd);
        out.history = done(result);
      }
    } catch (error) {
      budget.add(billedUsdOf(error));
      const failure = translateBacklinkFailure(error);
      out.failed.set(part, failure);
      if (stopsTheRun(failure)) stop = failure;
      else if (!(failure instanceof ServiceError)) throw failure;
    }
  }
  return out;
}

function searchParams(r: BacklinkResolved) {
  return {
    target: { host: r.target.host, path: r.target.path, scope: r.target.scope },
    includeSpam: r.includeSpam,
  };
}

function searchLabel(r: BacklinkResolved): string {
  const t = translator(de);
  return [r.target.display, t(`research.target.scope.${r.target.scope}`)].join(
    " · ",
  );
}

/**
 * Records the search once per run, with everything the run was charged, failed
 * billed calls included. The money is spent either way, so a failure here is
 * logged and the answer is still returned without a cuid.
 */
async function recordRun(
  r: BacklinkResolved,
  costUsd: number,
  options: { keepParams?: boolean; answerKeys?: (string | null)[] } = {},
): Promise<string | null> {
  try {
    const row = await recordSearch({
      projectId: r.project.id,
      actor: r.actor,
      kind: BACKLINK_RESEARCH_KIND,
      params: searchParams(r),
      // The switch is a view of the same search: it does not make a new entry.
      identity: { target: searchParams(r).target },
      // A history run has no spam switch: it must not change the stored one.
      keepParams: options.keepParams ?? false,
      label: searchLabel(r),
      costUsd,
      answerKeys: options.answerKeys,
    });
    return row.cuid;
  } catch (error) {
    log.error({ err: error }, "could not record a backlink search");
    return null;
  }
}

/**
 * The history entry of this target, if the list still has it, with these stored
 * answers kept readable under it. `touch` moves it to the top, as a visit does.
 */
export async function keepBacklinkAnswers(
  r: BacklinkResolved,
  answerKeys: readonly (string | null)[],
  options: { touch: boolean },
): Promise<string | null> {
  const entry = await researchSearchRepo.findByParamsHash(
    r.project.id,
    BACKLINK_RESEARCH_KIND,
    hashSearchIdentity({ target: searchParams(r).target }),
  );
  if (!entry) return null;
  if (options.touch) await researchSearchRepo.touch(entry.id);
  await linkSearchAnswers(r.project.id, entry.id, answerKeys);
  return entry.cuid;
}

// ---------------------------------------------------------------------------
// Building the answers from what a run paid for.

type SummarySource = {
  data: BacklinkSummaryAnswer;
  costUsd: number;
  cached: boolean;
  fetchedAt: Date;
  /** Set by a read of an expired answer; a run has none. */
  stale?: boolean;
};

function hasBacklinkData(answer: BacklinkSummaryAnswer): boolean {
  const { backlinks, referringDomains, referringPages } = answer.values;
  return (
    answer.found &&
    [backlinks, referringDomains, referringPages].some(
      (value) => (value ?? 0) > 0,
    )
  );
}

function summaryResult(
  r: BacklinkResolved,
  source: SummarySource,
  extra: {
    searchCuid: string | null;
    snapshot: BacklinkSummaryResult["snapshot"];
  },
): BacklinkSummaryResult {
  const hasData = hasBacklinkData(source.data);
  const { figures, unavailable } = figuresOf(source.data.values, hasData);
  return {
    target: targetOf(r),
    // No data shows no figures: a zero would read as a measurement.
    figures,
    unavailable,
    spamFiltered: !r.includeSpam,
    hasData,
    isOwnDomain: isOwnDomainOrBelow(r.project, r.target.host),
    snapshot: extra.snapshot,
    costUsd: shownUsd(r, source.costUsd),
    cached: source.cached,
    fetchedAt: source.fetchedAt.toISOString(),
    stale: source.stale ?? false,
    searchCuid: extra.searchCuid,
  };
}

type HistorySource = {
  data: BacklinkHistoryAnswer;
  costUsd: number;
  cached: boolean;
  fetchedAt: Date;
  stale?: boolean;
};

function historyResult(
  r: BacklinkResolved,
  source: HistorySource,
  searchCuid: string | null,
  fullHistory = false,
): BacklinkHistoryResult {
  // The request asks for everything since the fixed start day (so the cache
  // key never moves); the view shows the last months only, counted from the day
  // the answer was fetched, so an old result keeps the months it was sold with.
  const firstMonth = historyDateFrom(
    source.fetchedAt,
    BACKLINK_HISTORY_MONTHS,
  ).slice(0, 7);
  const points = fullHistory
    ? source.data.points
    : source.data.points.filter((point) => point.month >= firstMonth);
  const hasData = points.some(
    (point) => (point.backlinks ?? 0) > 0 || (point.referringDomains ?? 0) > 0,
  );
  return {
    target: targetOf(r),
    // A domain with no links shows no chart, not a line at zero.
    points: hasData ? points : [],
    includesSubdomains: null,
    hasData,
    costUsd: shownUsd(r, source.costUsd),
    cached: source.cached,
    fetchedAt: source.fetchedAt.toISOString(),
    stale: source.stale ?? false,
    searchCuid,
  };
}

/**
 * The manual snapshot of the project's own domain (RANKH-54): a summary of
 * the domain with all its subdomains and every link (the switch on all) is the
 * figure the archive records, so it is kept for today at no cost. A scheduled
 * row of the day is not overwritten, a second manual one changes nothing.
 */
async function keepManualSnapshot(
  r: BacklinkResolved,
  paid: Done<BacklinkSummaryAnswer>,
): Promise<BacklinkSummaryResult["snapshot"]> {
  if (!r.includeSpam || !isArchiveTarget(r.project, r.target)) return null;
  try {
    return await writeSummarySnapshot({
      projectId: r.project.id,
      // The day the figures were measured, not the day they are looked at: an
      // answer from the cache is yesterday's measurement.
      day: utcDayOf(paid.fetchedAt),
      source: "manual",
      // A measured 0 is stored as 0; only a target the provider has no row for is empty.
      values: paid.data.found ? paid.data.values : null,
      // A cached answer has no entry of its own; the entry is the earlier paid call's.
      ledgerEntryId:
        paid.cached || paid.ledgerEntryId <= 0 ? null : paid.ledgerEntryId,
    });
  } catch (error) {
    log.error({ err: error }, "could not keep the manual backlink snapshot");
    return null;
  }
}

function fail(failed: Map<BacklinkPart, unknown>, part: BacklinkPart): never {
  throw failed.get(part);
}

/**
 * The figures of one target: counts, rank and spam scores. A request above
 * `maxCostUsd` is 422 `cost_above_max`, a project over its limit 402
 * `spend_limit_reached`, a provider account without the backlinks product 503
 * `backlinks_not_activated` (not charged); nothing is sent in the first two.
 */
export async function getBacklinkSummary(
  actor: Actor,
  projectCuid: string,
  input: BacklinkSummaryInput,
  options: BacklinkCallOptions = {},
): Promise<BacklinkSummaryResult> {
  return hidingAmounts(actor, () =>
    runBacklinkSummary(actor, projectCuid, input, options),
  );
}

async function runBacklinkSummary(
  actor: Actor,
  projectCuid: string,
  input: BacklinkSummaryInput,
  options: BacklinkCallOptions,
): Promise<BacklinkSummaryResult> {
  const r = await resolveBacklinkRequest(actor, projectCuid, input);
  const budget = new RunBudget(
    await agreedCeiling(actor, options, () =>
      fetchBacklinkSummary.estimate(r.ctx, {
        target: r.requestTarget,
        includeSpam: r.includeSpam,
      }),
    ),
  );
  const run = await runParts(r, ["summary"], budget);
  if (!run.summary) {
    // A billed failure is still part of the search's cost.
    if (budget.total > 0) await recordRun(r, budget.total);
    return fail(run.failed, "summary");
  }
  const snapshot = await keepManualSnapshot(r, run.summary);
  const searchCuid = await recordRun(r, budget.total, {
    answerKeys: [run.summary.answerKey],
  });
  return summaryResult(r, run.summary, { searchCuid, snapshot });
}

/**
 * The monthly points of a domain. A folder or a single address has none:
 * 400 `scope_not_supported` before any call.
 */
export async function getBacklinkHistory(
  actor: Actor,
  projectCuid: string,
  input: BacklinkHistoryInput,
  options: BacklinkCallOptions = {},
): Promise<BacklinkHistoryResult> {
  return hidingAmounts(actor, () =>
    runBacklinkHistory(actor, projectCuid, input, options),
  );
}

async function runBacklinkHistory(
  actor: Actor,
  projectCuid: string,
  input: BacklinkHistoryInput,
  options: BacklinkCallOptions,
): Promise<BacklinkHistoryResult> {
  // The history has no spam switch: the run leaves the stored one alone.
  const r = await resolveBacklinkRequest(actor, projectCuid, input, {
    history: true,
  });
  const budget = new RunBudget(
    await agreedCeiling(actor, options, () =>
      fetchBacklinkHistory.estimate(r.ctx, historyParams(r)),
    ),
  );
  const run = await runParts(r, ["history"], budget);
  if (!run.history) {
    if (budget.total > 0)
      await recordRun(r, budget.total, { keepParams: true });
    return fail(run.failed, "history");
  }
  const searchCuid = await recordRun(r, budget.total, {
    keepParams: true,
    answerKeys: [run.history.answerKey],
  });
  return historyResult(r, run.history, searchCuid);
}

/**
 * Summary and history of one target as one action, for the MCP tool of
 * RANKH-77. `maxCostUsd` is one budget: the worst cases of both calls are
 * checked against it before the first call, and what each call is charged
 * (a billed failure too) comes off it before the next. The answer is complete
 * per part: what was paid is returned even when the other part failed, with
 * the failed part named in `missing`. Only when no part succeeded is the first
 * failure thrown.
 */
export async function getBacklinkOverview(
  actor: Actor,
  projectCuid: string,
  input: BacklinkSummaryInput,
  options: BacklinkCallOptions = {},
): Promise<BacklinkOverviewResult> {
  return hidingAmounts(actor, () =>
    runBacklinkOverview(actor, projectCuid, input, options),
  );
}

async function runBacklinkOverview(
  actor: Actor,
  projectCuid: string,
  input: BacklinkSummaryInput,
  options: BacklinkCallOptions,
): Promise<BacklinkOverviewResult> {
  const r = await resolveBacklinkRequest(actor, projectCuid, input);
  const parts: BacklinkPart[] = ["summary"];
  const missing: BacklinkMissingPart[] = [];
  if (r.target.scope === "url") {
    missing.push({ part: "history", code: "scope_not_supported" });
  } else {
    parts.push("history");
  }

  const estimate = async () => {
    const estimates = await Promise.all([
      fetchBacklinkSummary.estimate(r.ctx, {
        target: r.requestTarget,
        includeSpam: r.includeSpam,
      }),
      ...(parts.includes("history")
        ? [fetchBacklinkHistory.estimate(r.ctx, historyParams(r))]
        : []),
    ]);
    return { maxUsd: estimates.reduce((sum, e) => sum + e.maxUsd, 0) };
  };
  const maxCostUsd = await agreedCeiling(actor, options, estimate);
  const budget = new RunBudget(maxCostUsd);
  // The whole action must fit before anything is sent.
  if (maxCostUsd !== undefined) budget.assertCovers((await estimate()).maxUsd);

  const run = await runParts(r, parts, budget);
  if (!run.summary && !run.history) {
    if (budget.total > 0) await recordRun(r, budget.total);
    throw run.failed.values().next().value;
  }
  for (const [part, error] of run.failed) {
    missing.push({ part, code: failureCode(error) });
  }
  const snapshot = run.summary
    ? await keepManualSnapshot(r, run.summary)
    : null;
  const searchCuid = await recordRun(r, budget.total, {
    answerKeys: [
      run.summary?.answerKey ?? null,
      run.history?.answerKey ?? null,
    ],
  });
  return {
    target: targetOf(r),
    summary: run.summary
      ? summaryResult(r, run.summary, { searchCuid, snapshot })
      : null,
    history: run.history ? historyResult(r, run.history, searchCuid) : null,
    missing,
    costUsd: shownUsd(r, budget.total),
  };
}

/**
 * Reopens a search from what was paid for, also after the cache time (then the
 * part says `stale`; `fullHistory` shows every stored month instead of the last
 * twelve): reads stored answers only (`peek`), so it makes no
 * request, writes no ledger entry and needs no credentials. A part whose answer
 * is not stored any more is `expired` in `missing`; nothing is ever paid for
 * here, and no snapshot is written. `touch: false` for a read that is not a
 * visit (an export).
 */
export async function reopenBacklinkOverview(
  actor: Actor,
  projectCuid: string,
  input: BacklinkSummaryInput & { fullHistory?: boolean },
  options: { touch?: boolean } = {},
): Promise<BacklinkOverviewResult> {
  const r = await resolveBacklinkRequest(actor, projectCuid, input);
  const missing: BacklinkMissingPart[] = [];

  const summaryHit = await fetchBacklinkSummary.peek(
    r.ctx,
    { target: r.requestTarget, includeSpam: r.includeSpam },
    { allowExpired: true },
  );
  let historyHit: ProviderStoredResult<BacklinkHistoryAnswer> | null = null;
  if (r.target.scope === "url") {
    missing.push({ part: "history", code: "scope_not_supported" });
  } else {
    historyHit = await fetchBacklinkHistory.peek(r.ctx, historyParams(r), {
      allowExpired: true,
    });
    if (!historyHit) missing.push({ part: "history", code: "expired" });
  }
  if (!summaryHit) missing.push({ part: "summary", code: "expired" });

  const searchCuid =
    summaryHit || historyHit
      ? await keepBacklinkAnswers(
          r,
          [summaryHit?.answerKey ?? null, historyHit?.answerKey ?? null],
          { touch: options.touch ?? true },
        )
      : null;

  // Reading costs nothing now; what the answer cost when it was paid for is not
  // this request's charge.
  const asCached = <D>(hit: ProviderStoredResult<D>) => ({
    data: hit.data,
    costUsd: 0,
    cached: true,
    fetchedAt: hit.fetchedAt,
    stale: hit.stale,
  });
  return {
    target: targetOf(r),
    summary: summaryHit
      ? summaryResult(r, asCached(summaryHit), {
          searchCuid,
          snapshot: null,
        })
      : null,
    history: historyHit
      ? historyResult(r, asCached(historyHit), searchCuid, input.fullHistory)
      : null,
    missing,
    costUsd: shownUsd(r, 0),
  };
}
