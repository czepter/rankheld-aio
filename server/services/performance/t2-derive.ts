import * as cwvRunRepo from "#server/repositories/cwv-run.repo";
import * as gscDailyRepo from "#server/repositories/gsc-daily.repo";
import * as gscDailyQueryRepo from "#server/repositories/gsc-daily-query.repo";
import * as gscDailyPageRepo from "#server/repositories/gsc-daily-page.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import * as snapshotRepo from "#server/repositories/snapshot.repo";
import * as unassignedKeywordDailyRepo from "#server/repositories/unassigned-keyword-daily.repo";
import { ServiceError } from "#server/services/errors";
import { findProjectByIdAsSystem } from "#server/services/projects/access";
import {
  UNASSIGNED_KEYWORD_COUNTRY_ALL,
  UNASSIGNED_KEYWORD_QUERY,
} from "~~/shared/utils/project-unassigned-keyword";

import type { SystemContext } from "#server/services/context";

/**
 * Service layer for server/workers/processors/t2-derive.ts.
 * Aggregates T1 raw data into project/query/page snapshots and query
 * volatilities with batched repository reads/writes and bounded concurrency.
 */

function toDateOnlyString(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");

  return `${year}-${month}-${day}`;
}

function daysBefore(date: Date, days: number) {
  const result = new Date(date);
  result.setDate(result.getDate() - days);
  return result;
}

/**
 * Calculate aggregates from raw GSC daily data for a project. Returns:
 * { clicks, impressions, ctr, position } summed/averaged over past 30 days.
 */
async function calculateProjectAggregates(
  projectId: number,
  beforeDate: Date,
): Promise<{
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}> {
  const thirtyDaysAgo = toDateOnlyString(daysBefore(beforeDate, 30));
  const beforeDateOnly = toDateOnlyString(beforeDate);

  const row = await gscDailyRepo.projectWindowAggregate(
    projectId,
    thirtyDaysAgo,
    beforeDateOnly,
  );

  return {
    clicks: row.totalClicks,
    impressions: row.totalImpressions,
    ctr: row.avgCtr,
    position: row.avgPosition,
  };
}

/**
 * Calculate average CWV scores from cwv_runs for a project over past 30 days.
 */
async function calculateProjectCwvAverages(
  projectId: number,
  beforeDate: Date,
): Promise<cwvRunRepo.CwvAverages> {
  const thirtyDaysAgo = new Date(beforeDate);
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

  return cwvRunRepo.averagesByProjectAndWindow(
    projectId,
    thirtyDaysAgo,
    beforeDate,
  );
}

/**
 * Fetch the prior-window aggregates used for 30-day delta calculations.
 */
async function fetchPriorWindowAggregates(
  projectId: number,
  beforeDate: Date,
): Promise<gscDailyRepo.PriorWindowAggregateRow> {
  const sixtyDaysAgo = daysBefore(beforeDate, 60);
  const thirtyDaysAgo = daysBefore(beforeDate, 30);
  const sixtyDaysAgoDateOnly = toDateOnlyString(sixtyDaysAgo);
  const thirtyDaysAgoDateOnly = toDateOnlyString(thirtyDaysAgo);

  return gscDailyRepo.priorWindowClicksAndCtrWithCwvPerformance(
    projectId,
    sixtyDaysAgoDateOnly,
    thirtyDaysAgoDateOnly,
    sixtyDaysAgo,
    // Exclusive upper bound. The current window is
    // [thirtyDaysAgo, beforeDate] inclusive, so an inclusive upper bound here
    // put the day exactly 30 days ago in BOTH aggregates — it counted once as
    // "now" and again as "before", which reports genuinely new data as no
    // change.
    thirtyDaysAgo,
  );
}

/**
 * Calculate deltas by comparing current period to 30 days ago.
 */
function calculateVs30dAgoDeltas(
  currentAggregates: Awaited<ReturnType<typeof calculateProjectAggregates>>,
  priorRow: gscDailyRepo.PriorWindowAggregateRow,
  currentAvgPerformanceScore?: number,
): {
  deltaClicks: number;
  deltaCtr: number;
  deltaPerformance?: number;
  changePercent: number;
} {
  const deltaClicks = currentAggregates.clicks - (priorRow.totalClicks || 0);
  const deltaCtr = currentAggregates.ctr - (priorRow.avgCtr || 0);
  const changePercent =
    (priorRow.totalClicks || 0) > 0
      ? (deltaClicks / (priorRow.totalClicks || 1)) * 100
      : 0;

  return {
    deltaClicks,
    deltaCtr,
    // Performance score now minus performance score then.
    //
    // The `!= null` matters: Drizzle skips a .mapWith() mapper entirely when
    // the column is NULL, so avgPerformanceScore arrives as `null`, not
    // `undefined`, whenever there is no CWV data in the prior window. An
    // `!== undefined` guard would pass for null and `ctr - null` coerces to
    // `ctr - 0`, silently populating this field in exactly the case it is
    // meant to skip.
    deltaPerformance:
      currentAvgPerformanceScore != null && priorRow.avgPerformanceScore != null
        ? currentAvgPerformanceScore - priorRow.avgPerformanceScore
        : undefined,
    changePercent,
  };
}

/**
 * Get top N queries by clicks over past 30 days.
 */
async function getTopQueries(
  propertyIds: number[],
  beforeDate: Date,
  limit: number = 10,
): Promise<
  Array<{
    query: string;
    clicks: number;
    impressions: number;
    ctr: number;
    position: number | null;
    isSynthetic?: boolean;
  }>
> {
  if (propertyIds.length === 0) {
    return [];
  }

  const thirtyDaysAgo = toDateOnlyString(daysBefore(beforeDate, 30));
  const beforeDateOnly = toDateOnlyString(beforeDate);

  const result = await gscDailyQueryRepo.topQueriesByClicksInWindow(
    propertyIds,
    thirtyDaysAgo,
    beforeDateOnly,
    limit,
  );

  const unassignedRow = await unassignedKeywordDailyRepo.sumByDateRange(
    propertyIds,
    thirtyDaysAgo,
    beforeDateOnly,
    UNASSIGNED_KEYWORD_COUNTRY_ALL,
  );
  const unassignedClicks = Number(unassignedRow?.clicks ?? 0);
  const unassignedImpressions = Number(unassignedRow?.impressions ?? 0);
  const unassignedQueries =
    unassignedClicks > 0 || unassignedImpressions > 0
      ? [
          {
            query: UNASSIGNED_KEYWORD_QUERY,
            clicks: unassignedClicks,
            impressions: unassignedImpressions,
            ctr:
              unassignedImpressions > 0
                ? unassignedClicks / unassignedImpressions
                : 0,
            position: null,
            isSynthetic: true,
          },
        ]
      : [];

  return [...result, ...unassignedQueries]
    .sort((a, b) => b.clicks - a.clicks)
    .slice(0, limit);
}

/**
 * Get top N pages by clicks over past 30 days.
 */
async function getTopPages(
  propertyIds: number[],
  beforeDate: Date,
  limit: number = 10,
): Promise<
  Array<{
    page: string;
    clicks: number;
    impressions: number;
    ctr: number;
    position: number;
  }>
> {
  if (propertyIds.length === 0) {
    return [];
  }

  const thirtyDaysAgo = toDateOnlyString(daysBefore(beforeDate, 30));
  const beforeDateOnly = toDateOnlyString(beforeDate);

  return gscDailyPageRepo.topPagesByClicksInWindow(
    propertyIds,
    thirtyDaysAgo,
    beforeDateOnly,
    limit,
  );
}

/**
 * Calculate population variance for a numeric series.
 */
function calculateVariance(values: number[]): number {
  if (values.length < 2) return 0;

  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  return (
    values.reduce((sum, val) => sum + Math.pow(val - mean, 2), 0) /
    values.length
  );
}

/**
 * Calculate volatility score (0-100) based on variance in clicks/impressions.
 * Higher variance = higher volatility score.
 */
function calculateVolatilityScore(values: number[]): number {
  if (values.length < 2) return 0;

  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  if (mean === 0) return 0;

  const variance =
    values.reduce((sum, val) => sum + Math.pow(val - mean, 2), 0) /
    values.length;
  const stdDev = Math.sqrt(variance);
  const coeffVariation = (stdDev / mean) * 100;

  return Math.min(coeffVariation, 100);
}

async function getUnassignedQueryDailyValues(
  projectId: number,
  beforeDate: Date,
  days: number = 30,
): Promise<number[]> {
  const startDate = toDateOnlyString(daysBefore(beforeDate, days));
  const beforeDateOnly = toDateOnlyString(beforeDate);

  return unassignedKeywordDailyRepo.clicksSeriesForProject(
    projectId,
    UNASSIGNED_KEYWORD_COUNTRY_ALL,
    startDate,
    beforeDateOnly,
  );
}

// NOTE: `getPageDailyValues` (a per-page clicks-series lookup, analogous to
// `getQueryDailyValues`) was defined in the original t2-derive.ts but never
// called anywhere in `processT2Derive` — the query_volatilities loop only
// ever iterates `topQueries`, never `topPages`. It is genuinely dead code in
// the original, same as the also-unused `calculateTrend` helper, so neither
// is ported here; `gscDailyPageRepo.clicksSeriesForPage` (added for it) is
// kept in the repository in case a future caller needs the exact same query
// shape.

/**
 * Count position changes across consecutive days in a date-ordered series.
 */
function countPositionChangesFromSeries(
  series: ReadonlyArray<{ position: number | null }>,
): number {
  let changeCount = 0;
  for (let i = 1; i < series.length; i++) {
    const current = series[i];
    const previous = series[i - 1];
    if (current && previous && current.position !== previous.position) {
      changeCount++;
    }
  }

  return changeCount;
}

export type T2DeriveResult = {
  status: "success";
  projectId: number;
  projectSnapshotProjectId: number | undefined;
  querySnapshotsCount: number;
  pageSnapshotsCount: number;
  queryVolatilitiesCount: number;
};

/**
 * Runs the full T2 derivation for a project: aggregates T1 raw data into
 * project/query/page snapshots and query volatilities. Returns the same
 * summary shape `processT2Derive` used to return directly; the processor
 * layers its progress events and the cache-warm enqueue around this call.
 *
 * Throws `ServiceError(404, "Project ${projectId} not found")` when the
 * project does not exist. The message is verbatim what this threw as a plain
 * `Error` before, because the processor's characterization test pins the
 * text; the class changed so the worker adapter can tell "this job names a
 * row that is gone" from "something broke" and dead-letter the first without
 * retrying it three times. `ServiceError` is the layer-correct way to say
 * that — services cannot import bullmq, exactly as they cannot import h3.
 * See server/workers/lib/job-failures.ts for the translation.
 */
export async function runT2Derive(
  system: SystemContext,
  projectId: number,
  now: Date,
): Promise<T2DeriveResult> {
  const project = await findProjectByIdAsSystem(system, projectId);

  if (!project) {
    throw new ServiceError(404, `Project ${projectId} not found`);
  }

  const beforeDate = new Date(now);
  beforeDate.setHours(0, 0, 0, 0);
  const validForDate = toDateOnlyString(beforeDate);
  const thirtyDaysAgo = toDateOnlyString(daysBefore(beforeDate, 30));

  // Step 1: project_snapshots (at most 2 concurrent GSC hypertable scans)
  const [projectAggs, cwvAvgs, priorRow, propertyIds] = await Promise.all([
    calculateProjectAggregates(projectId, beforeDate),
    calculateProjectCwvAverages(projectId, beforeDate),
    fetchPriorWindowAggregates(projectId, beforeDate),
    gscPropertyRepo.idsByProjectAndOptionalPropertyId(projectId),
  ]);
  const deltas = calculateVs30dAgoDeltas(
    projectAggs,
    priorRow,
    cwvAvgs.avgPerformanceScore,
  );

  await snapshotRepo.deleteProjectSnapshot(projectId, validForDate);

  const projectSnapshot = await snapshotRepo.insertProjectSnapshot({
    projectId,
    validForDate,
    metrics: {
      clicks: projectAggs.clicks,
      impressions: projectAggs.impressions,
      ctr: projectAggs.ctr,
      position: projectAggs.position,
      avg_lcp: cwvAvgs.avgLcp,
      avg_fid: cwvAvgs.avgFid,
      avg_cls: cwvAvgs.avgCls,
      performance_score: cwvAvgs.avgPerformanceScore,
    },
    vs30dAgo: {
      delta_clicks: deltas.deltaClicks,
      delta_ctr: deltas.deltaCtr,
      delta_performance: deltas.deltaPerformance,
      change_percent: deltas.changePercent,
    },
  });

  // Steps 2 & 3 reads in parallel (at most 2 concurrent GSC hypertable scans:
  // `topQueriesByClicksInWindow` + `topPagesByClicksInWindow`, followed by
  // `unassignedKeywordDailyRepo.sumByDateRange` inside `getTopQueries`).
  const [topQueries, topPages] = await Promise.all([
    getTopQueries(propertyIds, beforeDate, 10),
    getTopPages(propertyIds, beforeDate, 10),
  ]);

  // Step 2: query_snapshots
  const querySnapshotRows: snapshotRepo.QuerySnapshotInsert[] = topQueries.map(
    (queryData) => ({
      projectId,
      validForDate,
      query: queryData.query,
      clicks: queryData.clicks,
      impressions: queryData.impressions,
      ctr: queryData.ctr,
      position: queryData.position,
    }),
  );

  await snapshotRepo.deleteQuerySnapshots(projectId, validForDate);
  if (querySnapshotRows.length > 0) {
    await snapshotRepo.insertQuerySnapshots(querySnapshotRows);
  }

  // Step 3: page_snapshots
  const pageSnapshotRows: snapshotRepo.PageSnapshotInsert[] = topPages.map(
    (pageData) => ({
      projectId,
      pageId: null,
      validForDate,
      clicks: pageData.clicks,
      impressions: pageData.impressions,
      ctr: pageData.ctr,
      position: pageData.position,
    }),
  );

  await snapshotRepo.deletePageSnapshots(projectId, validForDate);
  if (pageSnapshotRows.length > 0) {
    await snapshotRepo.insertPageSnapshots(pageSnapshotRows);
  }

  // Step 4: query_volatilities — batch all non-synthetic queries into 1 scan
  const nonSyntheticQueries = topQueries
    .filter((queryData) => !queryData.isSynthetic)
    .map((queryData) => queryData.query);
  const hasSyntheticQuery = topQueries.some((queryData) =>
    Boolean(queryData.isSynthetic),
  );

  const [batchedSeriesRows, unassignedDailyValues] = await Promise.all([
    nonSyntheticQueries.length > 0 && propertyIds.length > 0
      ? gscDailyQueryRepo.dailyClicksAndPositionSeriesForQueries(
          propertyIds,
          nonSyntheticQueries,
          thirtyDaysAgo,
          validForDate,
        )
      : Promise.resolve([]),
    hasSyntheticQuery
      ? getUnassignedQueryDailyValues(projectId, beforeDate)
      : Promise.resolve([]),
  ]);

  const seriesByQuery = new Map<
    string,
    gscDailyQueryRepo.QueryDailyClicksAndPositionRow[]
  >();
  for (const row of batchedSeriesRows) {
    const existing = seriesByQuery.get(row.query);
    if (existing) {
      existing.push(row);
    } else {
      seriesByQuery.set(row.query, [row]);
    }
  }

  const queryVolatilityRows: snapshotRepo.QueryVolatilityInsert[] =
    topQueries.map((queryData) => {
      const querySeries = queryData.isSynthetic
        ? undefined
        : (seriesByQuery.get(queryData.query) ?? []);
      const positionChanges = queryData.isSynthetic
        ? null
        : countPositionChangesFromSeries(querySeries ?? []);
      const dailyValues = queryData.isSynthetic
        ? unassignedDailyValues
        : (querySeries ?? []).map((row) => row.clicks);
      const volatilityScore = calculateVolatilityScore(dailyValues);
      const clickVariance = calculateVariance(dailyValues);

      return {
        projectId,
        validForDate,
        query: queryData.query,
        windowDays: 30,
        positionDelta: positionChanges,
        clicksDelta: clickVariance,
        impressionsDelta: 0,
        volatilityScore,
      };
    });

  await snapshotRepo.deleteQueryVolatilities(projectId, validForDate);
  if (queryVolatilityRows.length > 0) {
    await snapshotRepo.insertQueryVolatilities(queryVolatilityRows);
  }

  return {
    status: "success",
    projectId,
    projectSnapshotProjectId: projectSnapshot[0]?.projectId,
    querySnapshotsCount: querySnapshotRows.length,
    pageSnapshotsCount: pageSnapshotRows.length,
    queryVolatilitiesCount: queryVolatilityRows.length,
  };
}
