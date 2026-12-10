import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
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
import { VOLUME_TASK_USD } from "~~/shared/utils/serp-cost-prices";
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
import { DEFAULT_SERP_DEPTH, SERP_MEASUREMENT_MAX_RETRIES } from "./constants";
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

const basis = costBasis;

export type AddEstimateInput = {
  keywords: readonly string[];
  device?: string;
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
): Promise<AddCostEstimate> {
  const {
    unit,
    fetchFrequency: frequency,
    newKeywords,
    alreadyTracked,
  } = await planAddKeywords(project, input.keywords, input);

  let oneTime: UsdRange = ZERO_USD_RANGE;
  let monthly: UsdRange = ZERO_USD_RANGE;
  for (const keyword of newKeywords) {
    const taskUsd = serpTaskUsd({
      depth: DEFAULT_SERP_DEPTH,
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

  return {
    ...basis(),
    newKeywords: newKeywords.length,
    alreadyTracked,
    operatorKeywords: countSerpOperatorKeywords(newKeywords),
    oneTime: roundUsdRange(oneTime),
    monthly: roundUsdRange(monthly),
    budget: await checkSerpBudget(
      project.id,
      () => addRowsChange(newKeywords, unit, frequency),
      { userId: project.userId },
    ),
  };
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
): Promise<BulkCostEstimate> {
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
        monthlyRangeFor(row.keyword, tier),
      );
    }
    if (!row.active) {
      reactivate = addUsdRanges(
        reactivate,
        monthlyRangeFor(row.keyword, frequency),
      );
      continue;
    }
    current = addUsdRanges(current, monthlyRangeFor(row.keyword, frequency));
    for (const tier of SERP_FETCH_FREQUENCIES) {
      byFrequency[tier] = addUsdRanges(
        byFrequency[tier],
        monthlyRangeFor(row.keyword, tier),
      );
    }
  }

  return {
    ...basis(),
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
  };
}

/**
 * Projected monthly cost of everything the project actively tracks: each
 * keyword and device on the project's own cadence, plus one search-volume
 * refresh per month and location/language group.
 */
export async function getProjectMonthlyForecast(
  projectId: number,
): Promise<ProjectCostForecast> {
  const active = (await trackedKeywordRepo.listByProject(projectId)).filter(
    (row) => row.active,
  );
  return forecastFromRows(await toForecastRows(active));
}
