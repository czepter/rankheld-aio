/**
 * The list coverage (shared/utils/serp-coverage.ts) of stored days, for the
 * readers: joins a ranking row's result count with the day's measurement at
 * the depth the project measures at (RANKH-115).
 */
import * as serpMeasurementRepo from "#server/repositories/serp-measurement.repo";
import { serpDepthOfProject } from "#server/services/serp/depth";
import { listCoverage, type ListCoverage } from "~~/shared/utils/serp-coverage";
import type { SerpMeasurementStatus } from "~~/shared/utils/serp-measurement";

export type CoverageMeasurement = {
  serpKeywordId: number;
  date: string;
  status: string;
  depthRequested?: number | null;
  depthFetched: number | null;
  /** Readers that load the full row pass it on; see ListCoverageInput. */
  failedPages?: readonly number[] | null;
};

export type CoverageOf = (row: {
  serpKeywordId: number;
  date: string;
  resultCount?: number | null;
  seResultsCount: number | null;
}) => ListCoverage;

export function coverageOf(
  measurements: readonly CoverageMeasurement[],
  measurementDepth: number,
): CoverageOf {
  const byDay = new Map(
    measurements.map((m) => [`${m.serpKeywordId}|${m.date}`, m]),
  );
  return (row) => {
    const measurement = byDay.get(`${row.serpKeywordId}|${row.date}`);
    return listCoverage(
      {
        status:
          (measurement?.status as SerpMeasurementStatus | undefined) ?? null,
        depthRequested: measurement?.depthRequested ?? null,
        depthFetched: measurement?.depthFetched ?? null,
        failedPages: measurement?.failedPages,
        // A stored SERP always has results: 0 is the column default, not a count.
        resultCount: row.resultCount || null,
        seResultsCount: row.seResultsCount,
      },
      measurementDepth,
    );
  };
}

export async function loadCoverage(
  projectId: number,
  serpKeywordIds: number[],
  from: string,
  to: string,
): Promise<{
  coverage: CoverageOf;
  measurementDepth: number;
  measurements: CoverageMeasurement[];
}> {
  const [measurements, measurementDepth] = await Promise.all([
    serpMeasurementRepo.listByUnitsInRange(serpKeywordIds, from, to, projectId),
    serpDepthOfProject(projectId),
  ]);
  return {
    coverage: coverageOf(measurements, measurementDepth),
    measurementDepth,
    measurements,
  };
}

/**
 * Loads coverage for a current window and its comparison window with a single
 * `serpDepthOfProject` lookup. When the two ranges overlap or touch, runs one
 * combined `serp_measurements` query and slices the rows per window; when they
 * are disjoint (e.g. a 28-day year-over-year comparison), keeps two bounded
 * queries instead of scanning the empty months in between.
 */
export async function loadComparisonCoverage(
  projectId: number,
  serpKeywordIds: number[],
  currentRange: { from: string; to: string },
  comparisonRange: { from: string; to: string },
): Promise<{
  measurementDepth: number;
  current: {
    coverage: CoverageOf;
    measurements: CoverageMeasurement[];
  };
  comparison: {
    coverage: CoverageOf;
    measurements: CoverageMeasurement[];
  };
}> {
  const rangesOverlapOrTouch =
    comparisonRange.to >= currentRange.from &&
    comparisonRange.from <= currentRange.to;

  if (rangesOverlapOrTouch) {
    const mergedFrom =
      comparisonRange.from < currentRange.from
        ? comparisonRange.from
        : currentRange.from;
    const mergedTo =
      comparisonRange.to > currentRange.to
        ? comparisonRange.to
        : currentRange.to;
    const [allMeasurements, measurementDepth] = await Promise.all([
      serpMeasurementRepo.listByUnitsInRange(
        serpKeywordIds,
        mergedFrom,
        mergedTo,
        projectId,
      ),
      serpDepthOfProject(projectId),
    ]);
    const currentMeasurements = allMeasurements.filter(
      (m) => m.date >= currentRange.from && m.date <= currentRange.to,
    );
    const comparisonMeasurements = allMeasurements.filter(
      (m) => m.date >= comparisonRange.from && m.date <= comparisonRange.to,
    );
    return {
      measurementDepth,
      current: {
        coverage: coverageOf(currentMeasurements, measurementDepth),
        measurements: currentMeasurements,
      },
      comparison: {
        coverage: coverageOf(comparisonMeasurements, measurementDepth),
        measurements: comparisonMeasurements,
      },
    };
  }

  const [currentMeasurements, comparisonMeasurements, measurementDepth] =
    await Promise.all([
      serpMeasurementRepo.listByUnitsInRange(
        serpKeywordIds,
        currentRange.from,
        currentRange.to,
        projectId,
      ),
      serpMeasurementRepo.listByUnitsInRange(
        serpKeywordIds,
        comparisonRange.from,
        comparisonRange.to,
        projectId,
      ),
      serpDepthOfProject(projectId),
    ]);
  return {
    measurementDepth,
    current: {
      coverage: coverageOf(currentMeasurements, measurementDepth),
      measurements: currentMeasurements,
    },
    comparison: {
      coverage: coverageOf(comparisonMeasurements, measurementDepth),
      measurements: comparisonMeasurements,
    },
  };
}
