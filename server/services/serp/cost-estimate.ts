import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import type { Actor } from "#server/services/context";
import { shownEstimate } from "#server/services/spend/owner-amounts";
import {
  addUsdRanges,
  countSerpOperatorKeywords,
  hasSerpOperator,
  measurementsPerMonth,
  roundUsdRange,
  serpTaskUsd,
  usdRange,
  volumeTaskCount,
  ZERO_USD_RANGE,
  type AddCostEstimate,
  type BulkCostEstimate,
  type ProjectCostForecast,
  type UsdRange,
} from "~~/shared/utils/serp-cost-estimate";
import {
  toCostEstimate,
  ZERO_COST_ESTIMATE,
  type CostAssumption,
  type CostEstimate,
  type ShownAmounts,
  type WithEstimate,
} from "~~/shared/utils/cost-estimate";
import {
  SERP_COST_PRICES_AS_OF,
  VOLUME_TASK_USD,
} from "~~/shared/utils/serp-cost-prices";
import {
  SERP_FETCH_FREQUENCIES,
  type SerpFetchFrequency,
} from "~~/shared/utils/serp-fetch-frequency";
import { planAddKeywords } from "./add-plan";
import {
  addRowsChange,
  checkSerpBudget,
  patchRowsChange,
  type RowPatch,
} from "./budget";
import { SERP_MEASUREMENT_MAX_RETRIES } from "./constants";
import { serpDepthOfAccount, serpDepthOfProject } from "./depth";
import {
  checkMeasurementQuota,
  getProjectMeasurementQuota,
} from "./measurement-quota";
import {
  costBasis,
  forecastFromRows,
  frequencyOrMedium,
  monthlyRangeFor,
  toForecastRows,
} from "./forecast";

/**
 * Cost estimate for DataForSEO runs, computed from the same inputs the real
 * write paths use. Read-only: nothing here enqueues, writes or reserves.
 *
 * Every amount is an upper bound per task (DataForSEO refunds pages it does
 * not return) and is "own need": it uses the project's own cadence and ignores
 * other projects tracking the same unit, so it never reveals that another
 * project tracks a keyword.
 */

/** Same cap as `POST …/tracked-keywords`. */
export const MAX_ESTIMATE_KEYWORDS = 500;

/** What every rank-tracking estimate assumes; the UI renders them from `cost.assumptions.*`. */
function baseAssumptions(
  depth: number,
  extra: CostAssumption[] = [],
): CostAssumption[] {
  return [
    { key: "depth", params: { depth } },
    { key: "retries", params: { count: SERP_MEASUREMENT_MAX_RETRIES } },
    ...extra,
  ];
}

export type AddEstimateInput = {
  keywords: readonly string[];
  fetchFrequency?: string;
  locationCode?: number;
  languageCode?: string;
};

/**
 * What `POST …/tracked-keywords` would cost right now: a first SERP task per
 * new tracking row (even when another project already measures the unit,
 * because explicit ids bypass the cadence check) and one search-volume task.
 */
export async function estimateAddKeywords(
  project: {
    id: number;
    userId: string;
    defaultSerpLocationCode: number | null;
    defaultSerpLanguageCode: string | null;
  },
  input: AddEstimateInput,
  /**
   * `withBudget` also checks the account budget, which reads the rows of every
   * project of the owner. Without it `budget` is `null`.
   * `withQuota` checks the owner's measurement quota, which is not an amount
   * and so does not depend on `withBudget`.
   */
  options: { withBudget?: boolean; withQuota?: boolean } = {},
): Promise<WithEstimate<AddCostEstimate>> {
  const {
    unit,
    fetchFrequency: frequency,
    newKeywords,
    alreadyTracked,
  } = await planAddKeywords(project, input.keywords, input);
  const depth = await serpDepthOfAccount(project.userId);

  let oneTime: UsdRange = ZERO_USD_RANGE;
  let monthly: UsdRange = ZERO_USD_RANGE;
  for (const keyword of newKeywords) {
    const taskUsd = serpTaskUsd({
      depth,
      hasOperator: hasSerpOperator(keyword),
    });
    oneTime = addUsdRanges(
      oneTime,
      usdRange(taskUsd, SERP_MEASUREMENT_MAX_RETRIES),
    );
    monthly = addUsdRanges(
      monthly,
      usdRange(
        taskUsd,
        SERP_MEASUREMENT_MAX_RETRIES,
        measurementsPerMonth(frequency),
      ),
    );
  }

  // One volume task covers the whole batch (one location, one language). It
  // is an upper bound: it is skipped when every unit already has a volume this
  // month.
  if (newKeywords.length > 0) {
    const volumeUsd =
      volumeTaskCount([
        {
          locationCode: unit.locationCode,
          languageCode: unit.languageCode,
          keywords: newKeywords.length,
        },
      ]) * VOLUME_TASK_USD;
    oneTime = addUsdRanges(oneTime, {
      typicalUsd: volumeUsd,
      worstCaseUsd: volumeUsd,
    });
  }

  const operatorKeywords = countSerpOperatorKeywords(newKeywords);
  const oneTimeRounded = roundUsdRange(oneTime);
  // What adding costs now: the first measurement of each new keyword and the
  // first search-volume task. Nothing new, nothing to pay (skips the confirm step).
  const estimate: CostEstimate =
    newKeywords.length === 0
      ? { ...ZERO_COST_ESTIMATE, pricesAsOf: SERP_COST_PRICES_AS_OF }
      : toCostEstimate(
          oneTimeRounded,
          newKeywords.length,
          baseAssumptions(
            depth,
            operatorKeywords > 0
              ? [{ key: "operators", params: { count: operatorKeywords } }]
              : [],
          ),
          SERP_COST_PRICES_AS_OF,
        );

  return {
    ...costBasis(depth),
    estimate,
    newKeywords: newKeywords.length,
    alreadyTracked,
    operatorKeywords,
    oneTime: oneTimeRounded,
    monthly: roundUsdRange(monthly),
    budget: options.withBudget
      ? await checkSerpBudget(
          project.id,
          () => addRowsChange(newKeywords, unit, frequency),
          { userId: project.userId },
        )
      : null,
    quota: options.withQuota
      ? await checkMeasurementQuota(project.id, () => ({
          add: newKeywords.length,
          fetchFrequency: frequency,
        }))
      : null,
  };
}

/**
 * The monthly amount an action ADDS: reactivating paused rows and/or moving the
 * selection to a faster cadence. A change that keeps or lowers the monthly cost
 * is free, so its estimate is zero and the confirm step is skipped.
 */
function bulkEstimate(
  ranges: {
    current: UsdRange;
    reactivate: UsdRange;
    byFrequency: Record<SerpFetchFrequency, UsdRange>;
    byFrequencyAll: Record<SerpFetchFrequency, UsdRange>;
  },
  matched: number,
  depth: number,
  action?: RowPatch,
): CostEstimate {
  if (!action)
    return { ...ZERO_COST_ESTIMATE, pricesAsOf: SERP_COST_PRICES_AS_OF };
  const reactivating = action.active === true;
  const frequency = action.fetchFrequency;
  let after: UsdRange = ranges.current;
  if (frequency && reactivating) after = ranges.byFrequencyAll[frequency];
  else if (frequency) after = ranges.byFrequency[frequency];
  else if (reactivating) {
    after = addUsdRanges(ranges.current, ranges.reactivate);
  }
  const rise: UsdRange = {
    typicalUsd: Math.max(0, after.typicalUsd - ranges.current.typicalUsd),
    worstCaseUsd: Math.max(0, after.worstCaseUsd - ranges.current.worstCaseUsd),
  };
  if (rise.worstCaseUsd === 0) {
    return { ...ZERO_COST_ESTIMATE, pricesAsOf: SERP_COST_PRICES_AS_OF };
  }
  return toCostEstimate(
    roundUsdRange(rise),
    matched,
    [{ key: "monthlyRise" }, ...baseAssumptions(depth)],
    SERP_COST_PRICES_AS_OF,
  );
}

/**
 * Monthly effect of the bulk actions on a selection of the project's tracked
 * keywords (by cuid). Ids that are not the project's are ignored. Setting the
 * cadence, pausing and reactivating enqueue nothing; only the monthly cost
 * moves. Search volume is not part of this: it is refreshed per location and
 * language, not per keyword.
 */
export async function estimateBulkKeywords(
  projectId: number,
  trackedKeywordCuids: readonly string[],
  /**
   * The action the caller is about to submit. Only used for `budget`; without
   * it there is nothing to check against the budget and `budget` is `null`.
   */
  action?: RowPatch,
): Promise<WithEstimate<BulkCostEstimate>> {
  const depth = await serpDepthOfProject(projectId);
  const wanted = new Set(trackedKeywordCuids);
  const rows = (await trackedKeywordRepo.listByProject(projectId)).filter(
    (row) => wanted.has(row.cuid),
  );

  let current: UsdRange = ZERO_USD_RANGE;
  let reactivate: UsdRange = ZERO_USD_RANGE;
  const byFrequency: Record<SerpFetchFrequency, UsdRange> = {
    low: ZERO_USD_RANGE,
    medium: ZERO_USD_RANGE,
    high: ZERO_USD_RANGE,
  };
  const byFrequencyAll: Record<SerpFetchFrequency, UsdRange> = {
    low: ZERO_USD_RANGE,
    medium: ZERO_USD_RANGE,
    high: ZERO_USD_RANGE,
  };

  for (const row of rows) {
    const frequency = frequencyOrMedium(row.fetchFrequency);
    for (const tier of SERP_FETCH_FREQUENCIES) {
      byFrequencyAll[tier] = addUsdRanges(
        byFrequencyAll[tier],
        monthlyRangeFor(row.keyword, tier, depth),
      );
    }
    if (!row.active) {
      reactivate = addUsdRanges(
        reactivate,
        monthlyRangeFor(row.keyword, frequency, depth),
      );
      continue;
    }
    current = addUsdRanges(
      current,
      monthlyRangeFor(row.keyword, frequency, depth),
    );
    for (const tier of SERP_FETCH_FREQUENCIES) {
      byFrequency[tier] = addUsdRanges(
        byFrequency[tier],
        monthlyRangeFor(row.keyword, tier, depth),
      );
    }
  }

  const rounded = {
    current: roundUsdRange(current),
    reactivate: roundUsdRange(reactivate),
    byFrequency: {
      low: roundUsdRange(byFrequency.low),
      medium: roundUsdRange(byFrequency.medium),
      high: roundUsdRange(byFrequency.high),
    },
    byFrequencyAll: {
      low: roundUsdRange(byFrequencyAll.low),
      medium: roundUsdRange(byFrequencyAll.medium),
      high: roundUsdRange(byFrequencyAll.high),
    },
  };

  return {
    ...costBasis(depth),
    estimate: bulkEstimate(rounded, rows.length, depth, action),
    matched: rows.length,
    current: roundUsdRange(current),
    byFrequency: {
      low: roundUsdRange(byFrequency.low),
      medium: roundUsdRange(byFrequency.medium),
      high: roundUsdRange(byFrequency.high),
    },
    byFrequencyAll: {
      low: roundUsdRange(byFrequencyAll.low),
      medium: roundUsdRange(byFrequencyAll.medium),
      high: roundUsdRange(byFrequencyAll.high),
    },
    reactivate: roundUsdRange(reactivate),
    budget: action
      ? await checkSerpBudget(projectId, () =>
          patchRowsChange(new Set(rows.map((row) => row.cuid)), action),
        )
      : null,
    quota: action
      ? await checkMeasurementQuota(projectId, () => ({
          cuids: new Set(rows.map((row) => row.cuid)),
          patch: action,
        }))
      : null,
  };
}

/**
 * Projected monthly cost of everything the project actively tracks: each
 * keyword and device on the project's own cadence, plus one search-volume
 * refresh per month and location/language group.
 */
export async function getProjectMonthlyForecast(
  projectId: number,
  /** Who asks, for the owner's quota; without it `quota` is `null`. */
  viewer?: { userId: string; projectCuid: string },
): Promise<WithEstimate<ProjectCostForecast>> {
  const active = (await trackedKeywordRepo.listByProject(projectId)).filter(
    (row) => row.active,
  );
  const depth = await serpDepthOfProject(projectId);
  const forecast = forecastFromRows(await toForecastRows(active), depth);
  return {
    ...forecast,
    quota: viewer
      ? await getProjectMeasurementQuota(viewer.userId, viewer.projectCuid)
      : null,
    estimate: toCostEstimate(
      forecast.total,
      forecast.keywords,
      [{ key: "monthlyForecast" }, ...baseAssumptions(depth)],
      SERP_COST_PRICES_AS_OF,
    ),
  };
}

/** The response fields that carry USD figures. */
type AmountField =
  | "oneTime"
  | "monthly"
  | "current"
  | "byFrequency"
  | "byFrequencyAll"
  | "reactivate"
  | "serp"
  | "volumeUsd"
  | "total"
  | "budget";

const AMOUNT_FIELDS: readonly AmountField[] = [
  "oneTime",
  "monthly",
  "current",
  "byFrequency",
  "byFrequencyAll",
  "reactivate",
  "serp",
  "volumeUsd",
  "total",
  "budget",
];

type ShownResponse<T> = {
  [K in keyof T]: K extends "estimate"
    ? ShownAmounts<CostEstimate>
    : K extends AmountField
      ? T[K] | null
      : T[K];
};

/**
 * A response as its caller may see it. Everything that names an amount follows
 * `spend.ownersSeeAmounts`: the estimate keeps its units, the other USD fields
 * (and the budget check, which is made of amounts) are `null`.
 */
export async function withShownEstimate<T extends { estimate: CostEstimate }>(
  actor: Actor,
  response: Promise<T>,
): Promise<ShownResponse<T>> {
  const answer = await response;
  const estimate = await shownEstimate(actor, answer.estimate);
  const shown: Record<string, unknown> = { ...answer, estimate };
  if (!estimate.amountsVisible) {
    for (const field of AMOUNT_FIELDS) {
      if (field in shown) shown[field] = null;
    }
  }
  return shown as ShownResponse<T>;
}
