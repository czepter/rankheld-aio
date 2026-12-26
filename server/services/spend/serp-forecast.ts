import * as serpKeywordRepo from "#server/repositories/serp-keyword.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import {
  addUsdRanges,
  hasSerpOperator,
  measurementsPerMonth,
  roundUsd,
  roundUsdRange,
  serpPagesForDepth,
  serpTaskUsd,
  usdRange,
  volumeTaskCount,
  ZERO_USD_RANGE,
  type ProjectCostForecast,
  type SerpCostBasis,
  type UsdRange,
  type VolumeGroup,
} from "~~/shared/utils/serp-cost-estimate";
import {
  SERP_COST_PRICES_AS_OF,
  VOLUME_TASK_USD,
} from "~~/shared/utils/serp-cost-prices";
import {
  isSerpFetchFrequency,
  type SerpFetchFrequency,
} from "~~/shared/utils/serp-fetch-frequency";
import {
  DEFAULT_SERP_FETCH_FREQUENCY,
  DEFAULT_SERP_LANGUAGE,
  DEFAULT_SERP_LOCATION_CODE,
} from "~~/shared/utils/serp-tracking-defaults";
import { SERP_MEASUREMENT_MAX_RETRIES } from "./serp-constants";

/**
 * The monthly forecast as a pure function of a project's tracked rows. Kept
 * apart from the endpoints' estimates so a budget check can ask "what would
 * the forecast be if these rows changed" without touching the database twice.
 * `depth` is the SERP depth of the account that owns the rows (RANKH-106).
 */

export function costBasis(depth: number): SerpCostBasis {
  return {
    depth,
    pagesPerTask: serpPagesForDepth(depth),
    pricesAsOf: SERP_COST_PRICES_AS_OF,
  };
}

export function frequencyOrMedium(value: string): SerpFetchFrequency {
  return isSerpFetchFrequency(value) ? value : DEFAULT_SERP_FETCH_FREQUENCY;
}

/** Monthly cost of one tracked keyword on its cadence. */
export function monthlyRangeFor(
  keyword: string,
  frequency: SerpFetchFrequency,
  depth: number,
): UsdRange {
  const unitUsd = serpTaskUsd({
    depth,
    hasOperator: hasSerpOperator(keyword),
  });
  return usdRange(
    unitUsd,
    SERP_MEASUREMENT_MAX_RETRIES,
    measurementsPerMonth(frequency),
  );
}

/** One tracking of one unit: what the forecast needs to know about it. */
export type ForecastRow = {
  cuid: string;
  keyword: string;
  active: boolean;
  fetchFrequency: SerpFetchFrequency;
  locationCode: number;
  languageCode: string;
};

/** Forecast over the active rows; inactive ones cost nothing. */
export function forecastFromRows(
  rows: readonly ForecastRow[],
  depth: number,
): Omit<ProjectCostForecast, "quota"> {
  const active = rows.filter((row) => row.active);

  let serp: UsdRange = ZERO_USD_RANGE;
  for (const row of active) {
    serp = addUsdRanges(
      serp,
      monthlyRangeFor(row.keyword, row.fetchFrequency, depth),
    );
  }

  const groups: VolumeGroup[] = active.map((row) => ({
    locationCode: row.locationCode,
    languageCode: row.languageCode,
    keywords: 1,
  }));
  const volumeUsd = roundUsd(volumeTaskCount(groups) * VOLUME_TASK_USD);

  return {
    ...costBasis(depth),
    keywords: active.length,
    monthlyUnits: Math.round(
      active.reduce(
        (sum, row) => sum + measurementsPerMonth(row.fetchFrequency),
        0,
      ),
    ),
    serp: roundUsdRange(serp),
    volumeUsd,
    total: roundUsdRange(
      addUsdRanges(serp, { typicalUsd: volumeUsd, worstCaseUsd: volumeUsd }),
    ),
  };
}

/** Joins tracking rows with their unit's location and language. */
export async function toForecastRows(
  tracked: readonly trackedKeywordRepo.TrackedKeywordRow[],
): Promise<ForecastRow[]> {
  if (tracked.length === 0) return [];
  const units = await serpKeywordRepo.findByIds([
    ...new Set(tracked.map((row) => row.serpKeywordId)),
  ]);
  const unitById = new Map(units.map((unit) => [unit.id, unit]));
  return tracked.map((row) => {
    const unit = unitById.get(row.serpKeywordId);
    return {
      cuid: row.cuid,
      keyword: row.keyword,
      active: row.active,
      fetchFrequency: frequencyOrMedium(row.fetchFrequency),
      locationCode: unit?.locationCode ?? DEFAULT_SERP_LOCATION_CODE,
      languageCode: unit?.languageCode ?? DEFAULT_SERP_LANGUAGE,
    };
  });
}

/** Tracking rows of several projects with two queries in total. */
export async function listForecastRowsByProject(
  projectIds: readonly number[],
): Promise<Map<number, ForecastRow[]>> {
  const tracked = await trackedKeywordRepo.listByProjectIds(projectIds);
  const rows = await toForecastRows(tracked);
  const result = new Map<number, ForecastRow[]>(
    projectIds.map((id) => [id, []]),
  );
  tracked.forEach((row, index) => {
    result.get(row.projectId)?.push(rows[index]!);
  });
  return result;
}
