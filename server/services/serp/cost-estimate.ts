import * as serpKeywordRepo from "#server/repositories/serp-keyword.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import {
  addUsdRanges,
  countSerpOperatorKeywords,
  hasSerpOperator,
  measurementsPerMonth,
  roundUsd,
  roundUsdRange,
  serpPagesForDepth,
  serpTaskUsd,
  usdRange,
  volumeTaskCount,
  ZERO_USD_RANGE,
  type AddCostEstimate,
  type BulkCostEstimate,
  type ProjectCostForecast,
  type SerpCostBasis,
  type UsdRange,
  usdRangeForMode,
  type VolumeGroup,
} from "~~/shared/utils/serp-cost-estimate";
import {
  DEFAULT_SERP_MEASURE_MODE,
  isSerpMeasureMode,
  SERP_MEASURE_MODES,
  type SerpMeasureMode,
} from "~~/shared/utils/serp-measure-mode";
import {
  SERP_COST_PRICES_AS_OF,
  VOLUME_TASK_USD,
} from "~~/shared/utils/serp-cost-prices";
import {
  isSerpFetchFrequency,
  SERP_FETCH_FREQUENCIES,
  type SerpFetchFrequency,
} from "~~/shared/utils/serp-fetch-frequency";
import {
  normalizeSerpKeyword,
  serpKeywordUnitKey,
} from "~~/shared/utils/serp-keyword-normalize";
import {
  DEFAULT_SERP_DEPTH,
  resolveUnitInput,
  SERP_MEASUREMENT_MAX_RETRIES,
} from "./constants";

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

function basis(): SerpCostBasis {
  return {
    depth: DEFAULT_SERP_DEPTH,
    pagesPerTask: serpPagesForDepth(DEFAULT_SERP_DEPTH),
    pricesAsOf: SERP_COST_PRICES_AS_OF,
  };
}

function frequencyOrMedium(value: string): SerpFetchFrequency {
  return isSerpFetchFrequency(value) ? value : "medium";
}

function modeOrOnce(value: string | undefined): SerpMeasureMode {
  return isSerpMeasureMode(value) ? value : DEFAULT_SERP_MEASURE_MODE;
}

/** Monthly cost of one tracked keyword on its cadence and measure mode. */
function monthlyRangeFor(
  keyword: string,
  frequency: SerpFetchFrequency,
  mode: SerpMeasureMode,
) {
  const unitUsd = serpTaskUsd({
    depth: DEFAULT_SERP_DEPTH,
    hasOperator: hasSerpOperator(keyword),
  });
  return usdRangeForMode(
    unitUsd,
    mode,
    SERP_MEASUREMENT_MAX_RETRIES,
    measurementsPerMonth(frequency),
  );
}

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
    defaultSerpLocationCode: number | null;
    defaultSerpLanguageCode: string | null;
  },
  input: AddEstimateInput,
): Promise<AddCostEstimate> {
  const unit = resolveUnitInput({
    locationCode:
      input.locationCode ?? project.defaultSerpLocationCode ?? undefined,
    languageCode:
      input.languageCode ?? project.defaultSerpLanguageCode ?? undefined,
    device: input.device,
  });
  const frequency: SerpFetchFrequency = isSerpFetchFrequency(
    input.fetchFrequency,
  )
    ? input.fetchFrequency
    : "medium";

  // Normalise and deduplicate exactly as createTrackedKeywords does.
  const candidates = new Map<string, string>();
  for (const raw of input.keywords) {
    const normalized = normalizeSerpKeyword(raw);
    if (!normalized || candidates.has(normalized)) continue;
    candidates.set(normalized, raw.trim());
  }

  // A project already tracking the unit — active or paused — makes the insert
  // a no-op (unique project × unit), so it triggers no task.
  const trackedRows = (
    await trackedKeywordRepo.listByProject(project.id)
  ).filter((row) => candidates.has(row.normalizedKeyword));
  const trackedUnits = await serpKeywordRepo.findByIds([
    ...new Set(trackedRows.map((row) => row.serpKeywordId)),
  ]);
  const alreadyTrackedKeys = new Set(
    trackedUnits.map((row) =>
      serpKeywordUnitKey({
        normalizedKeyword: row.normalizedKeyword,
        locationCode: row.locationCode,
        languageCode: row.languageCode,
        device: row.device as typeof unit.device,
      }),
    ),
  );

  const newKeywords: string[] = [];
  let alreadyTracked = 0;
  for (const [normalizedKeyword, raw] of candidates) {
    if (
      alreadyTrackedKeys.has(serpKeywordUnitKey({ normalizedKeyword, ...unit }))
    ) {
      alreadyTracked += 1;
    } else {
      newKeywords.push(raw);
    }
  }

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
  const byMeasureMode: Record<SerpMeasureMode, UsdRange> = {
    once: ZERO_USD_RANGE,
    be_sure: ZERO_USD_RANGE,
  };

  for (const row of rows) {
    const frequency = frequencyOrMedium(row.fetchFrequency);
    const mode = modeOrOnce(row.measureMode);
    for (const tier of SERP_FETCH_FREQUENCIES) {
      byFrequencyAll[tier] = addUsdRanges(
        byFrequencyAll[tier],
        monthlyRangeFor(row.keyword, tier, mode),
      );
    }
    if (!row.active) {
      reactivate = addUsdRanges(
        reactivate,
        monthlyRangeFor(row.keyword, frequency, mode),
      );
      continue;
    }
    current = addUsdRanges(
      current,
      monthlyRangeFor(row.keyword, frequency, mode),
    );
    for (const tier of SERP_FETCH_FREQUENCIES) {
      byFrequency[tier] = addUsdRanges(
        byFrequency[tier],
        monthlyRangeFor(row.keyword, tier, mode),
      );
    }
    for (const option of SERP_MEASURE_MODES) {
      byMeasureMode[option] = addUsdRanges(
        byMeasureMode[option],
        monthlyRangeFor(row.keyword, frequency, option),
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
    byMeasureMode: {
      once: roundUsdRange(byMeasureMode.once),
      be_sure: roundUsdRange(byMeasureMode.be_sure),
    },
    reactivate: roundUsdRange(reactivate),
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

  let serp: UsdRange = ZERO_USD_RANGE;
  for (const row of active) {
    serp = addUsdRanges(
      serp,
      monthlyRangeFor(
        row.keyword,
        frequencyOrMedium(row.fetchFrequency),
        modeOrOnce(row.measureMode),
      ),
    );
  }

  let volumeUsd = 0;
  if (active.length > 0) {
    const units = await serpKeywordRepo.findByIds(
      active.map((row) => row.serpKeywordId),
    );
    const groups: VolumeGroup[] = units.map((unit) => ({
      locationCode: unit.locationCode,
      languageCode: unit.languageCode,
      keywords: 1,
    }));
    volumeUsd = roundUsd(volumeTaskCount(groups) * VOLUME_TASK_USD);
  }

  return {
    ...basis(),
    keywords: active.length,
    serp: roundUsdRange(serp),
    volumeUsd,
    total: roundUsdRange(
      addUsdRanges(serp, { typicalUsd: volumeUsd, worstCaseUsd: volumeUsd }),
    ),
  };
}
