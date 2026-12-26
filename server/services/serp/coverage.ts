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
